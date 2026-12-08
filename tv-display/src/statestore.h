#pragma once
// Local copy of the branch state (data-model.md: DisplayState).
// A snapshot replaces everything; then id'd events are applied in order and
// events with id <= lastEventId are dropped. Targeted messages (no id) are
// applied when they are for this display.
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

    // Returns false when the message was ignored (old id, other display, unknown type).
    bool handleMessage(const QJsonObject &msg);

    bool hasState() const { return m_hasState; }
    qint64 lastEventId() const { return m_lastEventId; }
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
    void snapshotApplied(const QDateTime &serverTime);
    void called(const Call &call);   // only for live events, never for snapshot contents
    void callsChanged();
    void queuesChanged();
    void settingsChanged();
    void branchChanged();
    void dayClosed();
    void playlistChanged(const QJsonValue &playlist); // object or null
    void displayCommand(const QString &command, const QVariantMap &args);
    void resyncNeeded();
    void changed(); // anything worth saving

private:
    void applySnapshot(const QJsonObject &data, bool live = true);
    void applyEvent(const QString &type, const QJsonObject &data);
    void setBranchSettings(const QJsonObject &effective);
    void recomputeSettings();
    void addCall(const Call &c);
    void requestResync(const QString &why);

    bool m_hasState = false;
    bool m_resyncPending = false;
    qint64 m_lastEventId = -1;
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
