#pragma once

#include <QJsonObject>
#include <QMap>
#include <QString>

// Reads what /live gives the kiosk: texts per language, settings, and the
// localized names of services and branches.
namespace texts {

// The text key in lang (texts of /live), with {placeholders} filled from
// vars. A language the text lacks falls back to French, then to the key.
QString text(const QJsonObject &live, const QString &key, const QString &lang,
             const QMap<QString, QString> &vars = {});

// A {fr, en?, ar?} object in lang, falling back to French.
QString localized(const QJsonValue &i18n, const QString &lang);

// A setting of /live.
QJsonValue setting(const QJsonObject &live, const QString &key);

// Fills {name} placeholders.
QString fill(QString s, const QMap<QString, QString> &vars);

} // namespace texts
