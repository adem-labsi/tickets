#pragma once
// Local copy of the branch state (data-model.md: DisplayState). Each GET /live answer
// replaces everything (contracts/README.md §2). Calls to announce are the recent calls that
// were not in the previous answer, oldest first; the first answer after (re)connecting
// announces nothing. Display commands come once, in the answer.
#include <QHash>
#include <QJsonArray>
#include <QJsonObject>
#include <QList>
#include <QObject>
#include <QVariantMap>

#include "call.h"

class StateStore : public QObject
{
    Q_OBJECT
public:
    static constexpr int MaxRecentCalls = 20;

    explicit StateStore(QObject *parent = nullptr);

    // A /live answer. announce: emit called() for the calls not in the previous answer
    // (false for the first read after connecting: those calls are not news).
    void applyLive(const QJsonObject &live, bool announce = true);

    bool hasState() const { return m_hasState; }
    QJsonObject branch() const { return m_branch; }
    QJsonObject display() const { return m_display; }
    QString displayId() const { return m_display.value(QLatin1String("id")).toString(); }
    QJsonValue playlist() const { return m_playlist; }
    QList<Call> recentCalls() const { return m_recentCalls; }
    // Active services in display order.
    QList<QJsonObject> services() const;
    QJsonObject service(const QString &id) const { return m_services.value(id); }
    QJsonObject queue(const QString &serviceId) const { return m_queues.value(serviceId); }
    // Effective settings: defaults < branch values from the server < this display's overrides.
    QVariantMap settings() const { return m_settings; }
    QVariant setting(const QString &key) const { return m_settings.value(key); }

    // Persistence (data-model.md: Persisted state).
    QJsonObject toJson() const;
    bool fromJson(const QJsonObject &o); // restores state without emitting called()

signals:
    void liveApplied();
    void called(const Call &call);   // only for new calls, never for what was already shown
    void callsChanged();
    void queuesChanged();
    void settingsChanged();
    void branchChanged();
    void dayClosed();
    void playlistChanged(const QJsonValue &playlist); // object or null
    void displayCommand(const QString &command, const QVariantMap &args);
    void changed(); // anything worth saving

private:
    void applyState(const QJsonObject &data, bool live);
    void recomputeSettings();

    bool m_hasState = false;
    QJsonObject m_branch;
    QJsonObject m_display;
    QJsonValue m_playlist;
    QJsonArray m_servicesRaw;
    QHash<QString, QJsonObject> m_services;
    QHash<QString, QJsonObject> m_counters;
    QHash<QString, QJsonObject> m_queues;
    QList<Call> m_recentCalls;
    QJsonObject m_branchSettings;
    QVariantMap m_settings;
};
