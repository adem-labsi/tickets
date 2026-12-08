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

# Update initramfs
in-target update-initramfs -u || true

# Return the installation status
[ "$rc" -eq 0 ]


# Setup Cage

cp -r /cdrom/cage/ /target/tmp/
[ -d /cdrom/screen-manager ] && cp -r /cdrom/screen-manager/ /target/tmp/
[ -d /cdrom/tv-display ] && cp -r /cdrom/tv-display/ /target/tmp/

in-target sh -c '
    # Kiosk user for cage: no password (locked), no sudo
    useradd -m -s /bin/bash kiosk
    cp /tmp/cage/cage@.service /etc/systemd/system/
    cp /tmp/cage/pam-cage /etc/pam.d/cage
    if [ -d /tmp/screen-manager ]; then
        install -m 755 /tmp/screen-manager/bq-screen-manager /usr/bin/
        install -D -m 644 /tmp/screen-manager/screen-manager.conf /etc/bank-queue/screen-manager.conf
    fi
    # TV display: the screen manager starts it on the HDMI output
    if [ -d /tmp/tv-display ]; then
        install -m 755 /tmp/tv-display/bq-tv /usr/bin/
        install -D -m 644 /tmp/tv-display/tv.conf /etc/bank-queue/tv.conf
        if [ -d /tmp/tv-display/voice ]; then
            mkdir -p /usr/share/bank-queue/tv
            cp -r /tmp/tv-display/voice /usr/share/bank-queue/tv/
        fi
        [ -f /etc/bank-queue/screen-manager.conf ] && \
            sed -i "/^\[tv\]/,/^\[/ s|^command=.*|command=/usr/bin/bq-tv|" /etc/bank-queue/screen-manager.conf
    fi
    systemctl enable cage@tty1.service
    systemctl set-default graphical.target
'


