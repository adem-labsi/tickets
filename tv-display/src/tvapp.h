#pragma once
// Owns the parts of bq-tv and exposes them to QML as the `tv` object.
#include <QDateTime>
#include <QObject>
#include <QTimer>
#include <QVariantMap>
#include <memory>

#include "config.h"
#include "voicepack.h"

class ad_cache;
class announcer;
class clip_player;
class commands;
class connection;
class playlist_scheduler;
class server_clock;
class state_store;
class variant_list_model;
struct call_t;

class tv_app : public QObject
{
    Q_OBJECT
    Q_PROPERTY(bool online READ online NOTIFY onlineChanged)
    Q_PROPERTY(bool has_state READ has_state NOTIFY branchChanged)
    Q_PROPERTY(QVariantMap settings READ settings NOTIFY settingsChanged)
    Q_PROPERTY(QVariantMap branch_name READ branch_name NOTIFY branchChanged)
    Q_PROPERTY(QVariantMap display_info READ display_info NOTIFY branchChanged)
    Q_PROPERTY(QString display_key READ display_key CONSTANT)
    Q_PROPERTY(QString server_url READ server_url CONSTANT)
    Q_PROPERTY(bool branch_configured READ branch_configured CONSTANT)
    Q_PROPERTY(QObject *calls READ calls CONSTANT)
    Q_PROPERTY(QObject *queues READ queues CONSTANT)
    Q_PROPERTY(QVariantMap current_call READ current_call NOTIFY current_callChanged)
    Q_PROPERTY(bool highlight READ highlight NOTIFY highlightChanged)
    Q_PROPERTY(bool announcing READ announcing NOTIFY announcingChanged)
    Q_PROPERTY(QVariantMap ad READ ad NOTIFY adChanged)
    Q_PROPERTY(bool identifying READ identifying NOTIFY identifyingChanged)

public:
    // player: plays the voice clips (owned by the caller).
    tv_app(const config_t &config, clip_player *player, QObject *parent = nullptr);
    ~tv_app() override;

    void start();

    bool online() const { return m_online; }
    bool has_state() const;
    QVariantMap settings() const;
    QVariantMap branch_name() const;
    QVariantMap display_info() const;
    QString display_key() const { return m_config.display_key; }
    QString server_url() const { return m_config.server_url.toString(); }
    bool branch_configured() const { return !m_config.branch_id.isEmpty(); }
    QObject *calls() const;
    QObject *queues() const;
    QVariantMap current_call() const { return m_current_call; }
    bool highlight() const { return m_highlight; }
    bool announcing() const;
    QVariantMap ad() const;
    bool identifying() const { return m_identify.isActive(); }

    Q_INVOKABLE QDateTime server_now() const;
    // A video ad ended (seq of the ad that was playing).
    Q_INVOKABLE void ad_ended(int seq);

    voice_pack_t &voice_pack() { return m_voice; }
    state_store *store() const { return m_store; }

signals:
    void onlineChanged();
    void settingsChanged();
    void branchChanged();
    void current_callChanged();
    void highlightChanged();
    void announcingChanged();
    void adChanged();
    void identifyingChanged();
    void restart_requested();

private:
    void set_online(bool on);
    void set_highlight(bool on);
    void refresh_rows();
    void on_playlist();
    void save_state();
    void load_state();
    QString state_path() const;

    config_t m_config;
    server_clock *m_clock;
    state_store *m_store;
    connection *m_conn;
    voice_pack_t m_voice;
    announcer *m_announcer;
    ad_cache *m_cache;
    playlist_scheduler *m_scheduler;
    std::unique_ptr<commands> m_commands;
    variant_list_model *m_calls, *m_queues;
    QVariantMap m_current_call;
    bool m_online = false;
    bool m_highlight = false;
    bool m_dirty = false;
    QTimer m_highlight_timer, m_identify, m_save_timer;
};
