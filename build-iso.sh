#!/bin/bash

sudo rm -rf isofiles
mkdir -p isofiles


### Extract files
7z x -oisofiles debian-13.8.0-amd64-DVD-1.iso


### Prepair Post Install Scripts
cp -vr ./scripts/ ./isofiles
cp -vr ./cage/ ./isofiles
cp -vr ./apps/ ./isofiles


### Custom packages (not on the DVD) -> isofiles/custom-debs

# If already exist
#cp -vr ./custom-debs/ ./isofiles

# Else
# Downloaded with all their dependencies; packages of a minimal Debian
# (already on the installed system) are left out.
CUSTOM_PKGS="postgresql,nginx,libqt6sql6-psql,cage,dbus,libpam-systemd,kbd,libqt6network6,qt6-wayland,cmake,make,g++,qt6-base-dev"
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
find -follow -type f ! -name md5sum.txt -print0 \
    | xargs -0 md5sum > isofiles/md5sum.txt

chmod -w isofiles/md5sum.txt

### Creating a New Bootable ISO Image
genisoimage -r -J -b isolinux/isolinux.bin -c isolinux/boot.cat -no-emul-boot -boot-load-size 4 -boot-info-table -o preseed-debian-13.8.0-amd64-DVD-1.iso isofiles

