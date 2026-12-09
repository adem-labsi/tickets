#!/bin/bash
# Build the offline installer ISO: Debian DVD-1 + preseed + our apps and packages.
#
#   ./build-iso.sh            rebuild only what changed since the last run
#   FORCE=1 ./build-iso.sh    redo every step (e.g. to pick up Debian updates)
#
# The base is Debian's DVD-1 ISO. With no tasksel the installer only puts the
# base system on disk; everything we add (postgresql, nginx, cage, the Qt
# runtime, ...) goes in /custom-debs with its dependencies.
#
# Each step keeps its output in build-cache/ with a hash of its inputs, and
# runs again only when that hash changes. The ISO is written by xorriso from
# the original image plus our files (no 4 GB extract, no full md5 pass), and
# keeps its BIOS + UEFI + USB (hybrid) boot.
#
# Needs: podman, xorriso, cpio, curl, go; node >= 22 for the admin dashboard.
set -euo pipefail
cd "$(dirname "$0")"

DEBIAN_VERSION=13.8.0
BASE_ISO=debian-$DEBIAN_VERSION-amd64-DVD-1.iso
OUT_ISO=preseed-debian-$DEBIAN_VERSION-amd64-DVD-1.iso
# Same point release as the ISO: packages downloaded here match its base system.
DEBIAN_IMAGE=docker.io/library/debian:${DEBIAN_VERSION%.0}
CACHE=build-cache
FORCE=${FORCE:-0}
mkdir -p "$CACHE"

log() { printf '\n### %s\n' "$*"; }

# Hash of the given files/dirs (names + contents), skipping build outputs.
inputs_hash() {
    find "$@" \( -name node_modules -o -name build -o -name .svelte-kit \
        -o -name test-results -o -name playwright-report \) -prune \
        -o -type f -print0 2>/dev/null | sort -z | xargs -0 sha256sum | sha256sum | cut -c1-64
}
# up_to_date <step> <hash>: the step's output is from these inputs.
up_to_date() { [ "$FORCE" != 1 ] && [ "$(cat "$CACHE/$1.hash" 2>/dev/null)" = "$2" ]; }
mark_done() { echo "$2" > "$CACHE/$1.hash"; }


### Base ISO: downloaded once, checked against Debian's SHA512SUMS
if [ ! -f "$BASE_ISO" ]; then
    log "Downloading $BASE_ISO"
    for url in https://cdimage.debian.org/debian-cd/current/amd64/iso-dvd \
               https://cdimage.debian.org/cdimage/archive/$DEBIAN_VERSION/amd64/iso-dvd; do
        if curl -fsSL "$url/SHA512SUMS" -o "$CACHE/SHA512SUMS" &&
           grep -q " $BASE_ISO\$" "$CACHE/SHA512SUMS"; then
            curl -fL --progress-bar "$url/$BASE_ISO" -o "$BASE_ISO.part"
            break
        fi
    done
    [ -f "$BASE_ISO.part" ] || { echo "ERROR: $BASE_ISO not found on cdimage.debian.org" >&2; exit 1; }
    (grep " $BASE_ISO\$" "$CACHE/SHA512SUMS" | sed "s/$BASE_ISO\$/$BASE_ISO.part/" | sha512sum -c --quiet) \
        || { echo "ERROR: $BASE_ISO checksum mismatch" >&2; rm -f "$BASE_ISO.part"; exit 1; }
    mv "$BASE_ISO.part" "$BASE_ISO"
fi


### Admin dashboard (static SPA at /admin/, specs/002-admin-dashboard/contracts/deploy.md)
h=$(inputs_hash admin contracts)
if up_to_date admin "$h" && [ -f admin/build/index.html ]; then
    log "Admin dashboard: unchanged"
elif command -v node >/dev/null 2>&1; then
    log "Admin dashboard: building"
    (cd admin && { [ -d node_modules ] || npm ci; } && npm run build:check) \
        || { echo "ERROR: admin build failed (or is over its size budget)" >&2; exit 1; }
    mark_done admin "$h"
elif [ -f admin/build/index.html ]; then
    echo "WARNING: node not found, using the existing admin/build (it may be out of date)" >&2
else
    echo "WARNING: admin not built, the installed system has no admin dashboard" >&2
fi


### Qt apps: compiled in a Debian container (build-qt-apps.sh) -> qt-apps/
if [ -d tv-display/voice ]; then
    grep -qs '"placeholder": true' tv-display/voice/*/pack.json \
        && echo "WARNING: tv-display/voice holds placeholder clips, not the final recordings" >&2
else
    echo "WARNING: no tv-display/voice: the TV will only show calls, without voice" >&2
fi
h=$(inputs_hash apps/ticket-reservation screen-manager tv-display contracts/settings.json \
    qt-build build-qt-apps.sh)
if up_to_date qt-apps "$h" && [ -f qt-apps/qt-apps.tar ]; then
    log "Qt apps: unchanged"
else
    log "Qt apps: building"
    DEBIAN_IMAGE=$DEBIAN_IMAGE ./build-qt-apps.sh
    mark_done qt-apps "$h"
fi


### Go API: Go's own build cache makes an unchanged build instant
log "Go API"
mkdir -p "$CACHE/api"
API_VERSION=$(git describe --tags --always --dirty 2>/dev/null || echo dev)
(cd golang && CGO_ENABLED=0 GOOS=linux GOARCH=amd64 \
    go build -trimpath -ldflags="-s -w -X ticket/internal/shared.Version=$API_VERSION" \
    -o "../$CACHE/api/tickets-api" ./cmd/tickets)
cp golang/deploy/* "$CACHE/api/"


### Custom packages (not installed by the base system) -> custom-debs
# Downloaded with their dependencies in a clean Debian container of the same
# point release, so packages its base already has are left out.
CUSTOM_PKGS="openssh-server sudo postgresql nginx cage dbus libpam-systemd kbd"
# Qt runtime: the libraries the apps link to (found by build-qt-apps.sh) plus
# what Qt loads at run time (platform plugins, QML modules).
#   Wayland platform:       qt6-wayland, qt6-qpa-plugins (Cage is a Wayland compositor)
#   QML/Quick:              qml6-module-* , libqt6svg6 (icons)
#   Video ads + sounds:     libqt6multimedia6 (ships the FFmpeg backend) + QML module
#   Hardware video decode:  va-driver-all (Intel + AMD/mesa VA-API; client hardware is unknown)
#   Arabic text:            fonts-noto-core (Noto Sans/Naskh Arabic)
#   Screen manager:         libqt6waylandcompositor6 + qml6-module-qtwayland-compositor
#   Sound over HDMI:        pipewire + pipewire-pulse + wireplumber, alsa-utils for testing
QT_PKGS="qt6-qpa-plugins qt6-wayland libqt6sql6-psql libqt6network6 libqt6svg6
    qml6-module-qtquick qml6-module-qtquick-window qml6-module-qtquick-controls
    qml6-module-qtquick-layouts qml6-module-qtquick-templates qml6-module-qtquick-shapes
    qml6-module-qtqml qml6-module-qtqml-models qml6-module-qtqml-workerscript
    libqt6multimedia6 qml6-module-qtmultimedia va-driver-all fonts-noto-core
    pipewire pipewire-pulse wireplumber alsa-utils
    libqt6waylandcompositor6 qml6-module-qtwayland-compositor"
CUSTOM_PKGS="$CUSTOM_PKGS $QT_PKGS $(cat qt-apps/runtime-packages.txt)"
CUSTOM_PKGS=$(echo $CUSTOM_PKGS | tr ' ' '\n' | sort -u | tr '\n' ' ')

h=$(echo "$DEBIAN_IMAGE $CUSTOM_PKGS" | sha256sum | cut -c1-64)
if up_to_date custom-debs "$h" && ls "$CACHE"/custom-debs/*.deb >/dev/null 2>&1; then
    log "Custom packages: unchanged (FORCE=1 to download Debian updates)"
else
    log "Custom packages: downloading"
    rm -rf "$CACHE/custom-debs"
    mkdir -p "$CACHE/custom-debs"
    # .deb files of the ISO pool: the base system the installer puts on disk.
    xorriso -indev "$BASE_ISO" -find /pool -name '*.deb' 2>/dev/null \
        | sed "s|.*/||; s|'\$||" > "$CACHE/pool.txt"
    # The install is 100% offline (main.sh gives apt no source but these files),
    # so apt resolves against the container's packages: any of them the ISO's
    # base may lack, or has in another version, is downloaded too. Only
    # required/important packages exactly as on the ISO are left out (the base
    # installer always installs those).
    podman run --rm -v "$PWD/$CACHE/custom-debs:/out:z" -v "$PWD/$CACHE/pool.txt:/pool.txt:ro,z" \
        "$DEBIAN_IMAGE" bash -euo pipefail -c "
        apt-get update -q
        DEBIAN_FRONTEND=noninteractive apt-get install -y -q --download-only \
            --no-install-recommends -o Dir::Cache::Archives=/out $CUSTOM_PKGS
        dpkg-query -W -f '\${Package} \${Version} \${Architecture} \${Priority}\n' |
        while read -r p v a prio; do
            f=\"\${p}_\${v#*:}_\${a}.deb\"
            case \$prio in required|important) grep -qxF \"\$f\" /pool.txt && continue ;; esac
            ls /out/\${p}_*.deb >/dev/null 2>&1 || echo \"\$p\"
        done > /tmp/extra
        if [ -s /tmp/extra ]; then
            echo \"Base packages not as on the ISO: \$(tr '\n' ' ' < /tmp/extra)\"
            cd /out && xargs -a /tmp/extra apt-get download -q
        fi
        rm -rf /out/partial /out/lock
    "
    # Check: every dependency is in custom-debs or the ISO's base, offline.
    podman run --rm -v "$PWD/$CACHE/custom-debs:/debs:ro,z" "$DEBIAN_IMAGE" bash -euo pipefail -c "
        mkdir -p /tmp/none && : > /tmp/none.list
        apt-get install -s -q --no-install-recommends \
            -o Dir::Etc::SourceList=/tmp/none.list -o Dir::Etc::SourceParts=/tmp/none \
            /debs/*.deb > /tmp/sim.log || { cat /tmp/sim.log; exit 1; }
    " || { echo "ERROR: custom-debs does not install offline" >&2; exit 1; }
    mark_done custom-debs "$h"
fi
echo "$(ls "$CACHE"/custom-debs/*.deb | wc -l) packages, $(du -sh "$CACHE/custom-debs" | cut -f1)"


### Installer initrds with the preseed
# Both installers: "Install" boots install.amd/, "Graphical install" (the
# menu's default) boots install.amd/gtk/.
INITRDS="install.amd/initrd.gz install.amd/gtk/initrd.gz"
h=$(echo "$BASE_ISO $(inputs_hash preseed.cfg)" | sha256sum | cut -c1-64)
if up_to_date initrd "$h" && [ -f "$CACHE/iso/install.amd/gtk/initrd.gz" ]; then
    log "Initrds: unchanged"
else
    log "Initrds: adding preseed.cfg"
    rm -rf "$CACHE/iso/install.amd"
    for f in $INITRDS; do
        mkdir -p "$CACHE/iso/$(dirname "$f")"
        xorriso -osirrox on -indev "$BASE_ISO" -extract "/$f" "$CACHE/iso/$f" 2>/dev/null
        chmod u+w "$CACHE/iso/$f"
        gunzip "$CACHE/iso/$f"
        echo ./preseed.cfg | cpio -H newc -o -A -F "$CACHE/iso/${f%.gz}" 2>/dev/null
        gzip -9 "$CACHE/iso/${f%.gz}"
    done
    mark_done initrd "$h"
fi


### Files added to the ISO (build-cache/iso, mapped onto the original image)
log "Assembling the ISO tree"
ISO_DIR=$CACHE/iso
rm -rf "$ISO_DIR/scripts" "$ISO_DIR/cage" "$ISO_DIR/apps" "$ISO_DIR/api" "$ISO_DIR/admin" \
    "$ISO_DIR/custom-debs" "$ISO_DIR/md5sum.txt"
cp -r scripts cage "$ISO_DIR/"
mkdir -p "$ISO_DIR/apps"
cp qt-apps/qt-apps.tar "$ISO_DIR/apps/"
cp -r "$CACHE/api" "$ISO_DIR/api"
if [ -f admin/build/index.html ]; then
    mkdir -p "$ISO_DIR/admin"
    cp -r admin/build "$ISO_DIR/admin/"
    cp admin/deploy/nginx-admin.conf "$ISO_DIR/admin/"
fi
# Hard links: no copy of the packages.
cp -al "$CACHE/custom-debs" "$ISO_DIR/custom-debs"

# md5sum.txt: the original one, with our files and the new initrds.
xorriso -osirrox on -indev "$BASE_ISO" -extract /md5sum.txt "$CACHE/md5sum.orig" 2>/dev/null
chmod u+w "$CACHE/md5sum.orig"
(
    cd "$ISO_DIR"
    find . -type f ! -name md5sum.txt -printf '%P\n' | sed 's|^|./|' | sort > ../md5.ours
    grep -vF -f <(sed 's|^|  |; s|$||' ../md5.ours) ../md5sum.orig || true
    xargs -a ../md5.ours -d '\n' md5sum
) > "$CACHE/md5sum.txt"
mv "$CACHE/md5sum.txt" "$ISO_DIR/md5sum.txt"
rm -f "$CACHE/md5.ours" "$CACHE/md5sum.orig"


### Write the ISO: original image + our tree, same boot setup (BIOS, UEFI, hybrid USB)
log "Writing $OUT_ISO"
rm -f "$OUT_ISO"
xorriso -indev "$BASE_ISO" -outdev "$OUT_ISO" \
    -boot_image any replay \
    -map "$ISO_DIR" / \
    -chmod_r a+rX,go-w / -- \
    2>&1 | grep -E 'Writing to|ISO image produced|FAILURE|SORRY' || true
[ -s "$OUT_ISO" ] || { echo "ERROR: xorriso did not write $OUT_ISO" >&2; exit 1; }
ls -lh "$OUT_ISO"
