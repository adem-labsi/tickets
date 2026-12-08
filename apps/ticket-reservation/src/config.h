#pragma once

#include <QList>
#include <QString>

// Local services shown in the setup wizard. Status = "can we open a TCP
// connection to 127.0.0.1:<port>".
struct WatchedApp {
    QString name;
    quint16 port;
};

inline const QList<WatchedApp> kWatchedApps = {
    {QStringLiteral("Go API"), 8080},
    {QStringLiteral("nginx"), 80},
    {QStringLiteral("PostgreSQL"), 5432},
};

// How often the wizard refreshes IP addresses and app status (ms).
constexpr int kRefreshIntervalMs = 2000;
// How long a port check may take before the app counts as not running (ms).
constexpr int kPortTimeoutMs = 1500;

// USB receipt printers appear as <dir>/lpN (Linux usblp driver).
constexpr const char *kPrinterDeviceDir = "/dev/usb";

// Services offered on the ticket reservation page (prefix, label).
struct Service {
    QString prefix;
    QString label;
};

inline const QList<Service> kServices = {
    {QStringLiteral("A"), QStringLiteral("Service A")},
    {QStringLiteral("B"), QStringLiteral("Service B")},
    {QStringLiteral("C"), QStringLiteral("Service C")},
};
