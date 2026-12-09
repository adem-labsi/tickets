#pragma once
// bq-tv configuration: /etc/bank-queue/tv.conf, overridden by the command line.
// Format: specs/001-tv-display/contracts/config.md
#include <QProcessEnvironment>
#include <QString>
#include <QUrl>

struct config_t
{
    QUrl server_url;        // e.g. http://127.0.0.1
    QString branch_id;      // empty: the server hosts one branch
    QString device_name;    // X-Device-Name on registration
    QString display_key;
    QString cache_dir;
    QString data_dir;
    QString voice_dir;

    struct overrides_t {
        QString server, branch, key;
    };

    // Reads the INI file (missing file = defaults), then applies overrides and
    // the environment (BQ_OUTPUT). machine_id_file is a parameter for the tests.
    static config_t load(const QString &path, const overrides_t &cli,
                       const QProcessEnvironment &env = QProcessEnvironment::systemEnvironment(),
                       const QString &machine_id_file = QStringLiteral("/etc/machine-id"));

    // GET /events?monitor=<display_key>: the table names, and this display online while open.
    QUrl events_url() const;
    // GET /live?client=display&branch_id=…&display_key=…: what the TV shows.
    QUrl live_url() const;
    // Resolves a server-relative URL such as /ads/x/file.
    QUrl resolve(const QString &relative) const;
};
