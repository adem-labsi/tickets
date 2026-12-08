#!/bin/bash

# Disable Wi-Fi API
echo "install cfg80211 /bin/false" > /target/etc/modprobe.d/no-wifi.conf

# Disable systemd time synchronization
in-target systemctl disable systemd-timesyncd.service \
    >/dev/null 2>&1 || true

# Disable automatic APT updates
in-target systemctl disable apt-daily.timer apt-daily-upgrade.timer \
    >/dev/null 2>&1 || true

# Disable periodic APT package list updates and unattended upgrades
echo 'APT::Periodic::Update-Package-Lists "0";' \
    > /target/etc/apt/apt.conf.d/99offline

echo 'APT::Periodic::Unattended-Upgrade "0";' \
    >> /target/etc/apt/apt.conf.d/99offline

# Install custom Debian packages
rc=0

if ls /cdrom/custom-debs/*.deb >/dev/null 2>&1; then
    mkdir -p /target/tmp/debs/none &&
    : > /target/tmp/debs/none.list &&
    cp /cdrom/custom-debs/*.deb /target/tmp/debs/ &&

    in-target sh -c '
        DEBIAN_FRONTEND=noninteractive apt-get install -y \
            --no-install-recommends \
            -o Dir::Etc::SourceList=/tmp/debs/none.list \
            -o Dir::Etc::SourceParts=/tmp/debs/none \
            /tmp/debs/*.deb \
            > /var/log/custom-debs.log 2>&1
    ' || rc=1

    # Clean up temporary package files
    rm -rf /target/tmp/debs
fi

# Build and install the Qt ticket reservation app -> /usr/local/bin/ticket-reservation
# (build dir outside the source: files copied from the CD are read-only)
if cp -r /cdrom/apps/ticket-reservation /target/tmp/; then
    in-target sh -c '
        {
            cmake -S /tmp/ticket-reservation -B /tmp/ticket-reservation-build \
                -DCMAKE_BUILD_TYPE=Release &&
            cmake --build /tmp/ticket-reservation-build -j"$(nproc)" &&
            cmake --install /tmp/ticket-reservation-build --prefix /usr/local
        } > /var/log/ticket-reservation-build.log 2>&1
    ' || rc=1
    rm -rf /target/tmp/ticket-reservation /target/tmp/ticket-reservation-build
else
    rc=1
fi

# Update initramfs
in-target update-initramfs -u || true

# Setup Cage

if cp -r /cdrom/cage/ /target/tmp/; then
    in-target sh -c '
        # Kiosk user for cage: no password (locked), no sudo.
        # Group lp: write access to USB printers (/dev/usb/lpN).
        useradd -m -s /bin/bash -G lp kiosk &&
        cp /tmp/cage/cage@.service /etc/systemd/system/ &&
        cp /tmp/cage/pam-cage /etc/pam.d/cage &&
        systemctl enable cage@tty1.service &&
        systemctl set-default graphical.target
    ' || rc=1
    rm -rf /target/tmp/cage
else
    rc=1
fi


# Return the installation status (non-zero = installer shows an error)
exit "$rc"


