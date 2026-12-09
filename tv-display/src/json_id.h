#pragma once
// Ids are JSON integers in the contract (README §1); the models keep them as QString map keys.
// Reading an integer id with QJsonValue::toString() would give an empty string, so go through here.
#include <QJsonObject>
#include <QJsonValue>
#include <QString>

inline QString id_text(const QJsonValue &v)
{
    if (v.isString())
        return v.toString();
    if (v.isDouble())
        return QString::number(v.toDouble(), 'g', 15);
    return {};
}

inline QString id_text(const QJsonObject &o, QLatin1String key)
{
    return id_text(o.value(key));
}
