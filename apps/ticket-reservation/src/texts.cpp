#include "texts.h"

#include <QJsonValue>

namespace texts {

QString fill(QString s, const QMap<QString, QString> &vars)
{
    for (auto it = vars.cbegin(); it != vars.cend(); ++it)
        s.replace(QLatin1Char('{') + it.key() + QLatin1Char('}'), it.value());
    return s;
}

QString localized(const QJsonValue &i18n, const QString &lang)
{
    const QJsonObject o = i18n.toObject();
    const QString v = o.value(lang).toString();
    if (!v.isEmpty())
        return v;
    return o.value(QLatin1String("fr")).toString();
}

QString text(const QJsonObject &live, const QString &key, const QString &lang, const QMap<QString, QString> &vars)
{
    const QJsonValue t = live.value(QLatin1String("texts")).toObject().value(key);
    const QString s = localized(t, lang);
    return fill(s.isEmpty() ? key : s, vars);
}

QJsonValue setting(const QJsonObject &live, const QString &key)
{
    return live.value(QLatin1String("settings")).toObject().value(key);
}

} // namespace texts
