#!/bin/bash

# Admin dashboard (static SPA at /admin/, specs/002-admin-dashboard/contracts/deploy.md).
# Built first, so a failure stops before the ISO is unpacked.
# Needs Node >= 22 on this machine only; the installed system just serves the files.
if command -v node >/dev/null 2>&1; then
    (
        cd ./admin &&
        { [ -d node_modules ] || npm ci; } &&
        npm run build:check
    ) || { echo "ERROR: admin build failed (or is over its size budget)" >&2; exit 1; }
elif [ -f ./admin/build/index.html ]; then
    echo "WARNING: node not found, using the existing admin/build (it may be out of date)" >&2
fi

sudo rm -rf isofiles
mkdir -p isofiles


### Extract files
7z x -oisofiles debian-13.8.0-amd64-DVD-1.iso


### Prepair Post Install Scripts
cp -vr ./scripts/ ./isofiles
cp -vr ./cage/ ./isofiles
cp -vr ./apps/ ./isofiles
# Screen manager (splits Cage between the kiosk touchscreen and the TV).
# Build it first: cmake -S screen-manager -B screen-manager/build && cmake --build screen-manager/build
if [ -x ./screen-manager/build/bq-screen-manager ]; then
    mkdir -p ./isofiles/screen-manager
    cp -v ./screen-manager/build/bq-screen-manager ./screen-manager/screen-manager.conf ./isofiles/screen-manager/
else
    echo "WARNING: screen-manager not built, Cage will show only the kiosk app, no TV" >&2
fi
# TV display app (bq-tv), shown on HDMI by the screen manager. Build it on Debian
# trixie (Qt 6.8): cmake -S tv-display -B tv-display/build && cmake --build tv-display/build
# Voice clips: tv-display/voice/ (final recordings, or placeholders from
# tv-display/tools/make-placeholder-voice.py tv-display/voice).
if [ -x ./tv-display/build/bq-tv ]; then
    mkdir -p ./isofiles/tv-display
    cp -v ./tv-display/build/bq-tv ./tv-display/tv.conf ./isofiles/tv-display/
    if [ -d ./tv-display/voice ]; then
        cp -r ./tv-display/voice ./isofiles/tv-display/
        grep -qs '"placeholder": true' ./tv-display/voice/*/pack.json \
            && echo "WARNING: tv-display/voice holds placeholder clips, not the final recordings" >&2
    else
        echo "WARNING: no tv-display/voice: the TV will only show calls, without voice" >&2
    fi
else
    echo "WARNING: tv-display not built, the TV shows the screen manager placeholder" >&2
fi
# Admin dashboard: built at the top of this script.
if [ -f ./admin/build/index.html ]; then
    mkdir -p ./isofiles/admin
    cp -r ./admin/build ./isofiles/admin/
    cp -v ./admin/deploy/nginx-admin.conf ./isofiles/admin/
else
    echo "WARNING: admin not built, the installed system has no admin dashboard" >&2
fi

### Go API: built here, the installed system has no Go toolchain
mkdir -p isofiles/api
API_VERSION=$(git describe --tags --always --dirty 2>/dev/null || echo dev)
(cd golang && CGO_ENABLED=0 GOOS=linux GOARCH=amd64 \
    go build -trimpath -ldflags="-s -w -X ticket/internal/shared.Version=$API_VERSION" \
    -o ../isofiles/api/tickets-api ./cmd/tickets) || exit 1
cp -v golang/deploy/* isofiles/api/


### Custom packages (not on the DVD) -> isofiles/custom-debs

# If already exist
#cp -vr ./custom-debs/ ./isofiles

# Else
# Downloaded with all their dependencies; packages of a minimal Debian
# (already on the installed system) are left out.
CUSTOM_PKGS="postgresql,nginx,libqt6sql6-psql,cage,dbus,libpam-systemd,kbd,libqt6network6,qt6-wayland,cmake,make,g++,qt6-base-dev"

# TV display app (Qt Quick + video + websocket client, runs under Cage)
#   QML/Quick runtime:      qml6-module-* , libqt6svg6 (icons)
#   Wayland platform:       qt6-wayland (Cage is a Wayland compositor)
#   Video ads + sounds:     libqt6multimedia6 (ships the FFmpeg backend) + QML module
#   Hardware video decode:  va-driver-all (Intel + AMD/mesa VA-API; client hardware is unknown)
#   Server connection:      QtNetwork (in libqt6network6, pulled by the Qt runtime): REST + Server-Sent Events
#   Arabic text:            fonts-noto-core (Noto Sans/Naskh Arabic)
#   Screen manager:         libqt6waylandcompositor6 + qml6-module-qtwayland-compositor
#   Sound over HDMI:        pipewire + pipewire-pulse + wireplumber (Qt audio goes through PulseAudio API), alsa-utils for testing
TV_PKGS="qml6-module-qtquick,qml6-module-qtquick-window,qml6-module-qtquick-controls,qml6-module-qtquick-layouts,qml6-module-qtquick-templates,qml6-module-qtquick-shapes,qml6-module-qtqml,qml6-module-qtqml-models,qml6-module-qtqml-workerscript,libqt6svg6,qt6-wayland,libqt6multimedia6,qml6-module-qtmultimedia,va-driver-all,fonts-noto-core,pipewire,pipewire-pulse,wireplumber,alsa-utils,libqt6waylandcompositor6,qml6-module-qtwayland-compositor"
CUSTOM_PKGS="$CUSTOM_PKGS,$TV_PKGS"
MIRROR=http://deb.debian.org/debian

sudo rm -rf debs-dl debs-base
sudo debootstrap --download-only --variant=minbase --include="$CUSTOM_PKGS" \
    trixie debs-dl "$MIRROR" || exit 1
sudo debootstrap --print-debs --variant=minbase trixie debs-base "$MIRROR" \
    | tr ' ' '\n' | sort -u > base.txt
[ -s base.txt ] || { echo "minbase package list is empty, stopping"; exit 1; }

mkdir -p isofiles/custom-debs
for f in debs-dl/var/cache/apt/archives/*.deb; do
    p=$(dpkg-deb -f "$f" Package)
    grep -qx "$p" base.txt || cp "$f" isofiles/custom-debs/
done
sudo rm -rf debs-dl debs-base base.txt




### Adding a Preseed File to the Initrd
chmod +w -R isofiles/install.amd/
gunzip isofiles/install.amd/initrd.gz
echo ./preseed.cfg | cpio -H newc -o -A -F isofiles/install.amd/initrd
gzip isofiles/install.amd/initrd
chmod -w -R isofiles/install.amd/

### Regenerating md5sum.txt
chmod +w isofiles/md5sum.txt

# Generate MD5 checksums for all files except md5sum.txt
(cd isofiles && find -follow -type f ! -name md5sum.txt -print0 \
    | xargs -0 md5sum > md5sum.txt)

chmod -w isofiles/md5sum.txt

### Creating a New Bootable ISO Image
genisoimage -r -J -b isolinux/isolinux.bin -c isolinux/boot.cat -no-emul-boot -boot-load-size 4 -boot-info-table -o preseed-debian-13.8.0-amd64-DVD-1.iso isofiles

