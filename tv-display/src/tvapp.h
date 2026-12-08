#pragma once
// Owns the parts of bq-tv and exposes them to QML as the `tv` object.
#include <QDateTime>
#include <QObject>
#include <QTimer>
#include <QVariantMap>
#include <memory>

#include "config.h"
#include "voicepack.h"

class AdCache;
class Announcer;
class ClipPlayer;
class Commands;
class Connection;
class PlaylistScheduler;
class ServerClock;
class StateStore;
class VariantListModel;
struct Call;

class TvApp : public QObject
{
    Q_OBJECT
    Q_PROPERTY(bool online READ online NOTIFY onlineChanged)
    Q_PROPERTY(bool hasState READ hasState NOTIFY branchChanged)
    Q_PROPERTY(QVariantMap settings READ settings NOTIFY settingsChanged)
    Q_PROPERTY(QVariantMap branchName READ branchName NOTIFY branchChanged)
    Q_PROPERTY(QVariantMap displayInfo READ displayInfo NOTIFY branchChanged)
    Q_PROPERTY(QString displayKey READ displayKey CONSTANT)
    Q_PROPERTY(QString serverUrl READ serverUrl CONSTANT)
    Q_PROPERTY(bool branchConfigured READ branchConfigured CONSTANT)
    Q_PROPERTY(QObject *calls READ calls CONSTANT)
    Q_PROPERTY(QObject *queues READ queues CONSTANT)
    Q_PROPERTY(QVariantMap currentCall READ currentCall NOTIFY currentCallChanged)
    Q_PROPERTY(bool highlight READ highlight NOTIFY highlightChanged)
    Q_PROPERTY(bool announcing READ announcing NOTIFY announcingChanged)
    Q_PROPERTY(QVariantMap ad READ ad NOTIFY adChanged)
    Q_PROPERTY(bool identifying READ identifying NOTIFY identifyingChanged)

public:
    // player: plays the voice clips (owned by the caller).
    TvApp(const Config &config, ClipPlayer *player, QObject *parent = nullptr);
    ~TvApp() override;

    void start();

    bool online() const { return m_online; }
    bool hasState() const;
    QVariantMap settings() const;
    QVariantMap branchName() const;
    QVariantMap displayInfo() const;
    QString displayKey() const { return m_config.displayKey; }
    QString serverUrl() const { return m_config.serverUrl.toString(); }
    bool branchConfigured() const { return !m_config.branchId.isEmpty(); }
    QObject *calls() const;
    QObject *queues() const;
    QVariantMap currentCall() const { return m_currentCall; }
    bool highlight() const { return m_highlight; }
    bool announcing() const;
    QVariantMap ad() const;
    bool identifying() const { return m_identify.isActive(); }

    Q_INVOKABLE QDateTime serverNow() const;
    // A video ad ended (seq of the ad that was playing).
    Q_INVOKABLE void adEnded(int seq);

    VoicePack &voicePack() { return m_voice; }
    StateStore *store() const { return m_store; }

signals:
    void onlineChanged();
    void settingsChanged();
    void branchChanged();
    void currentCallChanged();
    void highlightChanged();
    void announcingChanged();
    void adChanged();
    void identifyingChanged();
    void restartRequested();

private:
    void setOnline(bool on);
    void setHighlight(bool on);
    void refreshRows();
    void onPlaylist();
    void saveState();
    void loadState();
    QString statePath() const;

    Config m_config;
    ServerClock *m_clock;
    StateStore *m_store;
    Connection *m_conn;
    VoicePack m_voice;
    Announcer *m_announcer;
    AdCache *m_cache;
    PlaylistScheduler *m_scheduler;
    std::unique_ptr<Commands> m_commands;
    VariantListModel *m_calls, *m_queues;
    QVariantMap m_currentCall;
    bool m_online = false;
    bool m_highlight = false;
    bool m_dirty = false;
    QTimer m_highlightTimer, m_identify, m_saveTimer;
};
