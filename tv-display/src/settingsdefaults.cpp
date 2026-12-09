#include "settingsdefaults.h"

#include <QFile>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>

#include "log.h"

QVariantMap settings_defaults::for_display()
{
    static const QVariantMap defaults = [] {
        QVariantMap out;
        QFile f(QStringLiteral(":/contracts/settings.json"));
        if (!f.open(QIODevice::ReadOnly)) {
            qCWarning(lc_state) << "settings.json missing from resources";
            return out;
        }
        const QJsonArray defs = QJsonDocument::fromJson(f.readAll()).object().value(QLatin1String("settings")).toArray();
        for (const QJsonValue &v : defs) {
            const QJsonObject d = v.toObject();
            if (d.value(QLatin1String("audience")).toArray().contains(QStringLiteral("display")))
                out.insert(d.value(QLatin1String("key")).toString(), d.value(QLatin1String("default")).toVariant());
        }
        return out;
    }();
    return defaults;
}
