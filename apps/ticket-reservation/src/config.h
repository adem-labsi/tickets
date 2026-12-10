#pragma once

#include <QList>
#include <QSettings>
#include <QString>

// Local apps shown in the setup wizard. Status = "can we open a TCP
// connection to 127.0.0.1:<port>".
struct watched_app {
    QString name;
    quint16 port;
};

inline const QList<watched_app> k_watched_apps = {
    {QStringLiteral("Go API"), 8080},
    {QStringLiteral("nginx"), 80},
    {QStringLiteral("PostgreSQL"), 5432},
};

// How often the wizard refreshes IP addresses and app status (ms).
constexpr int k_refresh_interval_ms = 2000;
// How long a port check may take before the app counts as not running (ms).
constexpr int k_port_timeout_ms = 1500;

// Machine settings of the kiosk, from /etc/bank-queue/kiosk.conf (or the
// file in BQ_KIOSK_CONFIG). Everything the bank chooses (texts, layout,
// ticket) comes from the server instead.
//
//   [kiosk]
//   server=http://127.0.0.1:8080   ; the Go API
//   branch_id=                     ; empty: the only branch of the server
//   printer=/dev/ticket-printer    ; ESC/POS printer device or file; empty: no printer
struct kiosk_config {
    QString server = QStringLiteral("http://127.0.0.1:8080");
    int branch_id = 0;
    QString printer = QStringLiteral("/dev/ticket-printer"); // udev symlink, see cage/90-bq-printer.rules

    static kiosk_config load()
    {
        const QString path = qEnvironmentVariableIsSet("BQ_KIOSK_CONFIG")
            ? qEnvironmentVariable("BQ_KIOSK_CONFIG")
            : QStringLiteral("/etc/bank-queue/kiosk.conf");
        QSettings s(path, QSettings::IniFormat);
        kiosk_config c;
        c.server = s.value(QStringLiteral("kiosk/server"), c.server).toString();
        c.branch_id = s.value(QStringLiteral("kiosk/branch_id"), 0).toInt();
        c.printer = s.value(QStringLiteral("kiosk/printer"), c.printer).toString();
        while (c.server.endsWith(QLatin1Char('/')))
            c.server.chop(1);
        return c;
    }
};
