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
#include "json_id.h"

class state_store : public QObject
{
    Q_OBJECT
public:
    static constexpr int max_recent_calls = 20;

    explicit state_store(QObject *parent = nullptr);

    // A /live answer. announce: emit called() for the calls not in the previous answer
    // (false for the first read after connecting: those calls are not news).
    void apply_live(const QJsonObject &live, bool announce = true);

    bool has_state() const { return m_has_state; }
    QJsonObject branch() const { return m_branch; }
    QJsonObject display() const { return m_display; }
    QString display_id() const { return id_text(m_display, QLatin1String("id")); }
    QJsonValue playlist() const { return m_playlist; }
    QList<call_t> recent_calls() const { return m_recent_calls; }
    // Active services in display order.
    QList<QJsonObject> services() const;
    QJsonObject service(const QString &id) const { return m_services.value(id); }
    QJsonObject queue(const QString &service_id) const { return m_queues.value(service_id); }
    // Effective settings: defaults < branch values from the server < this display's overrides.
    QVariantMap settings() const { return m_settings; }
    QVariant setting(const QString &key) const { return m_settings.value(key); }

    // Persistence (data-model.md: Persisted state).
    QJsonObject to_json() const;
    bool from_json(const QJsonObject &o); // restores state without emitting called()

signals:
    void live_applied();
    void called(const call_t &call);   // only for new calls, never for what was already shown
    void callsChanged();
    void queuesChanged();
    void settingsChanged();
    void branchChanged();
    void day_closed();
    void playlistChanged(const QJsonValue &playlist); // object or null
    void display_command(const QString &command, const QVariantMap &args);
    void changed(); // anything worth saving

private:
    void apply_state(const QJsonObject &data, bool live);
    void recompute_settings();

    bool m_has_state = false;
    QJsonObject m_branch;
    QJsonObject m_display;
    QJsonValue m_playlist;
    QJsonArray m_services_raw;
    QHash<QString, QJsonObject> m_services;
    QHash<QString, QJsonObject> m_counters;
    QHash<QString, QJsonObject> m_queues;
    QList<call_t> m_recent_calls;
    QJsonObject m_branch_settings;
    QVariantMap m_settings;
};
