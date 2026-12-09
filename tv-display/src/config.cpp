#include "config.h"

#include <QDir>
#include <QFile>
#include <QSaveFile>
#include <QHostInfo>
#include <QSettings>
#include <QStandardPaths>
#include <QUrlQuery>

#include "log.h"

static QString read_machine_id(const QString &path)
{
    for (const QString &p : { path, QStringLiteral("/var/lib/dbus/machine-id") }) {
        QFile f(p);
        if (f.open(QIODevice::ReadOnly)) {
            const QString id = QString::fromLatin1(f.readAll()).trimmed();
            if (!id.isEmpty())
                return id;
        }
    }
    return QHostInfo::localHostName();
}

config_t config_t::load(const QString &path, const overrides_t &cli, const QProcessEnvironment &env,
                    const QString &machine_id_file)
{
    if (!path.isEmpty() && !QFile::exists(path))
        qCWarning(lc_app).noquote() << "config" << path << "not found, using defaults";
    QSettings ini(path, QSettings::IniFormat);
    auto value = [&ini](const char *key, const QString &def = {}) {
        const QString v = ini.value(QLatin1String(key)).toString().trimmed();
        return v.isEmpty() ? def : v;
    };

    config_t c;
    c.server_url = QUrl(cli.server.isEmpty() ? value("server/url", QStringLiteral("http://127.0.0.1")) : cli.server);
    c.branch_id = cli.branch.isEmpty() ? value("server/branch_id") : cli.branch;
    c.device_name = value("server/name");

    c.cache_dir = value("paths/cache_dir",
                       QStandardPaths::writableLocation(QStandardPaths::GenericCacheLocation)
                           + QStringLiteral("/bank-queue/bq-tv"));
    c.data_dir = value("paths/data_dir",
                      QStandardPaths::writableLocation(QStandardPaths::GenericDataLocation)
                          + QStringLiteral("/bank-queue/bq-tv"));
    c.voice_dir = value("paths/voice_dir", QStringLiteral("/usr/share/bank-queue/tv/voice"));
    c.display_key = cli.key.isEmpty() ? value("display/display_key") : cli.key;
    if (c.display_key.isEmpty()) {
        // The key must not change, or the TV registers again as a new display.
        // The first computed key is kept in data_dir and reused, e.g. when the TV
        // was unplugged at start and the output name is unknown.
        QFile saved(c.data_dir + QStringLiteral("/display-key"));
        if (saved.open(QIODevice::ReadOnly))
            c.display_key = QString::fromUtf8(saved.readAll()).trimmed();
        if (c.display_key.isEmpty()) {
            QString output = env.value(QStringLiteral("BQ_OUTPUT"));
            if (output.isEmpty())
                output = value("display/output", QStringLiteral("tv"));
            c.display_key = read_machine_id(machine_id_file) + QLatin1Char('-') + output;
            c.display_key.truncate(128); // contract: max_length 128
            QDir().mkpath(c.data_dir);
            QSaveFile out(saved.fileName());
            if (out.open(QIODevice::WriteOnly)) {
                out.write(c.display_key.toUtf8() + '\n');
                out.commit();
            }
        }
    }
    if (c.device_name.isEmpty())
        c.device_name = QStringLiteral("TV ") + c.display_key.right(12);
    return c;
}

// The API is at the root of the server (contracts/README.md §2).
static QUrl api_url(const QUrl &server, const QString &endpoint, const QUrlQuery &q)
{
    QUrl u = server;
    QString path = server.path();
    if (path.endsWith(QLatin1Char('/')))
        path.chop(1);
    u.setPath(path + endpoint);
    u.setQuery(q);
    return u;
}

QUrl config_t::events_url() const
{
    QUrlQuery q;
    q.addQueryItem(QStringLiteral("monitor"), display_key);
    return api_url(server_url, QStringLiteral("/events"), q);
}

QUrl config_t::live_url() const
{
    QUrlQuery q;
    q.addQueryItem(QStringLiteral("client"), QStringLiteral("display"));
    if (!branch_id.isEmpty())
        q.addQueryItem(QStringLiteral("branch_id"), branch_id);
    q.addQueryItem(QStringLiteral("display_key"), display_key);
    return api_url(server_url, QStringLiteral("/live"), q);
}

QUrl config_t::resolve(const QString &relative) const
{
    return server_url.resolved(QUrl(relative));
}
