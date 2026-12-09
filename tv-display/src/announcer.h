#pragma once
// Announcement queue (spec US2, research R4): calls are announced one at a
// time, in arrival order, never overlapping. The call being announced is the
// highlighted one. A call older than staleMs when it reaches the front is not
// spoken (it is still in the recent calls list).
#include <QObject>
#include <QQueue>
#include <QStringList>
#include <QTimer>
#include <functional>

#include "call.h"
#include "voicepack.h"

// Plays a list of files one after the other, then emits finished().
class ClipPlayer : public QObject
{
    Q_OBJECT
public:
    using QObject::QObject;
    virtual void play(const QStringList &files, int volumePercent) = 0;
    virtual void stop() = 0;
signals:
    void finished();
};

// No sound: each clip "lasts" clipMs. Used with BQ_AUDIO=null (tests, no sound card).
class TimedClipPlayer : public ClipPlayer
{
    Q_OBJECT
public:
    explicit TimedClipPlayer(int clipMs, QObject *parent = nullptr);
    void play(const QStringList &files, int volumePercent) override;
    void stop() override { m_timer.stop(); }
private:
    QTimer m_timer;
    int m_clipMs;
};

class Announcer : public QObject
{
    Q_OBJECT
    Q_PROPERTY(bool active READ isActive NOTIFY activeChanged)
public:
    using ServerNow = std::function<qint64()>;

    Announcer(ClipPlayer *player, const VoicePack *pack, ServerNow serverNowMs, QObject *parent = nullptr);

    void setVoiceSettings(const VoiceSettings &s) { m_settings = s; }
    void setStaleMs(int ms) { m_staleMs = ms; }
    // Minimum time each call stays as "current", so a burst stays readable
    // even when there is nothing to play (mode none).
    void setMinHoldMs(int ms) { m_minHoldMs = ms; }
    void setWatchdogMs(int ms) { m_watchdog.setInterval(ms); }

    void enqueue(const Call &call);
    void clear();
    bool isActive() const { return m_active; }
    Call current() const { return m_current; }
    int pending() const { return int(m_queue.size()); }

signals:
    void activeChanged(bool active);
    void started(const Call &call);
    void finished(const Call &call);
    void skipped(const Call &call);

private:
    void startNext();
    void maybeFinish();
    void setActive(bool a);

    ClipPlayer *m_player;
    const VoicePack *m_pack;
    ServerNow m_serverNow;
    VoiceSettings m_settings;
    QQueue<Call> m_queue;
    Call m_current;
    bool m_active = false;
    bool m_playing = false;
    QTimer m_hold, m_watchdog;
    int m_staleMs = 120000;
    int m_minHoldMs = 2000;
};
