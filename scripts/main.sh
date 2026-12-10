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

# Install the Qt apps, compiled for Debian trixie by build-qt-apps.sh:
#   ticket-reservation -> /usr/local/bin  (kiosk)
#   bq-screen-manager  -> /usr/bin + /etc/bank-queue/screen-manager.conf
#   bq-tv              -> /usr/bin + /etc/bank-queue/tv.conf + /usr/share/bank-queue/tv/voice
# GNU tar of the target (the installer's busybox tar lacks --no-overwrite-dir,
# which keeps the modes of the system's existing directories).
if cp /cdrom/apps/qt-apps.tar /target/tmp/qt-apps.tar; then
    in-target tar -xpf /tmp/qt-apps.tar -C / --no-overwrite-dir \
        > /target/var/log/qt-apps-install.log 2>&1 || rc=1
    rm -f /target/tmp/qt-apps.tar
else
    rc=1
fi

# Install the Go API -> /usr/local/bin/tickets-api (systemd: tickets-api.service)
# Runs as system user "tickets"; Postgres role/database are created on first
# start by db-setup.sh. The first admin login is admin / admin123 (plain text
# in /etc/tickets/api.env).
if cp -r /cdrom/api /target/tmp/tickets-api; then
    in-target sh -c '
        {
            useradd --system --home-dir /var/lib/tickets --shell /usr/sbin/nologin tickets &&
            install -m 755 /tmp/tickets-api/tickets-api /usr/local/bin/tickets-api &&
            install -D -m 755 /tmp/tickets-api/db-setup.sh /usr/local/lib/tickets/db-setup.sh &&
            install -m 644 /tmp/tickets-api/tickets-api.service /etc/systemd/system/ &&
            install -d -o tickets -g tickets -m 755 /var/lib/tickets /var/lib/tickets/media &&
            install -d -m 755 /etc/tickets &&
            printf "%s\n" \
                "DATABASE_URL=postgres:///tickets?host=/var/run/postgresql&user=tickets&sslmode=disable" \
                "MEDIA_DIR=/var/lib/tickets/media" \
                "ADMIN_USERNAME=admin" \
                "ADMIN_PASSWORD=admin123" > /etc/tickets/api.env &&
            systemctl enable tickets-api.service
        } > /var/log/tickets-api-install.log 2>&1
    ' || rc=1
    rm -rf /target/tmp/tickets-api
else
    rc=1
fi

# Admin dashboard: static files served by nginx at /admin/. The site that proxies the API
# includes the snippet (specs/002-admin-dashboard/contracts/deploy.md).
if [ -d /cdrom/admin/build ]; then
    {
        mkdir -p /target/usr/share/bank-queue/admin /target/etc/nginx/snippets &&
        cp -r /cdrom/admin/build/. /target/usr/share/bank-queue/admin/ &&
        chmod -R u+w,a+rX /target/usr/share/bank-queue/admin &&
        install -m 644 /cdrom/admin/nginx-admin.conf /target/etc/nginx/snippets/bank-queue-admin.conf
    } || rc=1
fi

# nginx site: Go API on everything, /media/ (ad videos), /admin/ (snippet above).
# Replaces Debian's default site. Without the admin build, the include is dropped
# so nginx still starts.
if [ -f /cdrom/api/nginx-tickets.conf ]; then
    {
        install -m 644 /cdrom/api/nginx-tickets.conf /target/etc/nginx/sites-available/tickets &&
        if [ ! -f /target/etc/nginx/snippets/bank-queue-admin.conf ]; then
            sed -i '/bank-queue-admin.conf/d' /target/etc/nginx/sites-available/tickets
        fi &&
        rm -f /target/etc/nginx/sites-enabled/default &&
        ln -sf ../sites-available/tickets /target/etc/nginx/sites-enabled/tickets &&
        in-target nginx -t > /target/var/log/nginx-site.log 2>&1
    } || rc=1
fi

# Update initramfs
in-target update-initramfs -u || true

# Setup Cage

if cp -r /cdrom/cage/ /target/tmp/; then
    in-target sh -c '
        # Kiosk user for cage: no password (locked), no sudo.
        # In group lp: the kiosk app writes tickets to the USB printer (/dev/ticket-printer).
        useradd -m -s /bin/bash -G lp kiosk &&
        cp /tmp/cage/cage@.service /etc/systemd/system/ &&
        install -m 755 /tmp/cage/bq-touch-output /usr/local/sbin/bq-touch-output &&
        install -m 644 /tmp/cage/90-bq-screens.rules /etc/udev/rules.d/90-bq-screens.rules &&
        install -m 644 /tmp/cage/90-bq-printer.rules /etc/udev/rules.d/90-bq-printer.rules &&
        cp /tmp/cage/pam-cage /etc/pam.d/cage || exit 1
        # Kiosk app: the Go API on this machine, the USB printer (90-bq-printer.rules).
        mkdir -p /etc/bank-queue &&
        printf "%s\n" "[kiosk]" "server=http://127.0.0.1:8080" "branch_id=" "printer=/dev/ticket-printer" \
            > /etc/bank-queue/kiosk.conf || exit 1
        # Screen manager (built above): kiosk app on the touchscreen, TV app on HDMI
        conf=/etc/bank-queue/screen-manager.conf
        if [ -f "$conf" ]; then
            sed -i "/^\[kiosk\]/,/^\[/ s|^command=.*|command=/usr/local/bin/ticket-reservation|" "$conf" &&
            sed -i "/^\[tv\]/,/^\[/ s|^command=.*|command=/usr/bin/bq-tv|" "$conf" || exit 1
        fi
        systemctl enable cage@tty1.service &&
        systemctl set-default graphical.target
    ' || rc=1
    rm -rf /target/tmp/cage
else
    rc=1
fi


# Return the installation status (non-zero = installer shows an error)
exit "$rc"


