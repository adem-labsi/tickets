#pragma once
// bq-tv configuration: /etc/bank-queue/tv.conf, overridden by the command line.
// Format: specs/001-tv-display/contracts/config.md
#include <QProcessEnvironment>
#include <QString>
#include <QUrl>

struct Config
{
    QUrl serverUrl;        // e.g. http://127.0.0.1
    QString branchId;      // empty: the server hosts one branch
    QString deviceName;    // X-Device-Name on registration
    QString displayKey;
    QString cacheDir;
    QString dataDir;
    QString voiceDir;

    struct Overrides {
        QString server, branch, key;
    };

    // Reads the INI file (missing file = defaults), then applies overrides and
    // the environment (BQ_OUTPUT). machineIdFile is a parameter for the tests.
    static Config load(const QString &path, const Overrides &cli,
                       const QProcessEnvironment &env = QProcessEnvironment::systemEnvironment(),
                       const QString &machineIdFile = QStringLiteral("/etc/machine-id"));

    // GET /events?monitor=<displayKey>: the table names, and this display online while open.
    QUrl eventsUrl() const;
    // GET /live?client=display&branchId=…&displayKey=…: what the TV shows.
    QUrl liveUrl() const;
    // Resolves a server-relative URL such as /ads/x/file.
    QUrl resolve(const QString &relative) const;
};
