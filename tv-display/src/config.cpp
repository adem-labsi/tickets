#include "config.h"

#include <QDir>
#include <QFile>
#include <QSaveFile>
#include <QHostInfo>
#include <QSettings>
#include <QStandardPaths>
#include <QUrlQuery>

#include "log.h"

static QString readMachineId(const QString &path)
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

Config Config::load(const QString &path, const Overrides &cli, const QProcessEnvironment &env,
                    const QString &machineIdFile)
{
    if (!path.isEmpty() && !QFile::exists(path))
        qCWarning(lcApp).noquote() << "config" << path << "not found, using defaults";
    QSettings ini(path, QSettings::IniFormat);
    auto value = [&ini](const char *key, const QString &def = {}) {
        const QString v = ini.value(QLatin1String(key)).toString().trimmed();
        return v.isEmpty() ? def : v;
    };

    Config c;
    c.serverUrl = QUrl(cli.server.isEmpty() ? value("server/url", QStringLiteral("http://127.0.0.1")) : cli.server);
    c.branchId = cli.branch.isEmpty() ? value("server/branchId") : cli.branch;
    c.deviceName = value("server/name");

    c.cacheDir = value("paths/cacheDir",
                       QStandardPaths::writableLocation(QStandardPaths::GenericCacheLocation)
                           + QStringLiteral("/bank-queue/bq-tv"));
    c.dataDir = value("paths/dataDir",
                      QStandardPaths::writableLocation(QStandardPaths::GenericDataLocation)
                          + QStringLiteral("/bank-queue/bq-tv"));
    c.voiceDir = value("paths/voiceDir", QStringLiteral("/usr/share/bank-queue/tv/voice"));
    c.displayKey = cli.key.isEmpty() ? value("display/displayKey") : cli.key;
    if (c.displayKey.isEmpty()) {
        // The key must not change, or the TV registers again as a new display.
        // The first computed key is kept in dataDir and reused, e.g. when the TV
        // was unplugged at start and the output name is unknown.
        QFile saved(c.dataDir + QStringLiteral("/display-key"));
        if (saved.open(QIODevice::ReadOnly))
            c.displayKey = QString::fromUtf8(saved.readAll()).trimmed();
        if (c.displayKey.isEmpty()) {
            QString output = env.value(QStringLiteral("BQ_OUTPUT"));
            if (output.isEmpty())
                output = value("display/output", QStringLiteral("tv"));
            c.displayKey = readMachineId(machineIdFile) + QLatin1Char('-') + output;
            c.displayKey.truncate(128); // contract: maxLength 128
            QDir().mkpath(c.dataDir);
            QSaveFile out(saved.fileName());
            if (out.open(QIODevice::WriteOnly)) {
                out.write(c.displayKey.toUtf8() + '\n');
                out.commit();
            }
        }
    }
    if (c.deviceName.isEmpty())
        c.deviceName = QStringLiteral("TV ") + c.displayKey.right(12);
    return c;
}

QUrl Config::webSocketUrl() const
{
    QUrl u = serverUrl;
    u.setScheme(serverUrl.scheme() == QLatin1String("https") ? QStringLiteral("wss") : QStringLiteral("ws"));
    QString path = serverUrl.path();
    if (path.endsWith(QLatin1Char('/')))
        path.chop(1);
    u.setPath(path + QStringLiteral("/api/v1/ws"));
    QUrlQuery q;
    q.addQueryItem(QStringLiteral("client"), QStringLiteral("display"));
    if (!branchId.isEmpty())
        q.addQueryItem(QStringLiteral("branchId"), branchId);
    q.addQueryItem(QStringLiteral("displayKey"), displayKey);
    u.setQuery(q);
    return u;
}

QUrl Config::resolve(const QString &relative) const
{
    return serverUrl.resolved(QUrl(relative));
}
