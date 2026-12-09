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
class clip_player : public QObject
{
    Q_OBJECT
public:
    using QObject::QObject;
    virtual void play(const QStringList &files, int volume_percent) = 0;
    virtual void stop() = 0;
signals:
    void finished();
};

// No sound: each clip "lasts" clip_ms. Used with BQ_AUDIO=null (tests, no sound card).
class timed_clip_player : public clip_player
{
    Q_OBJECT
public:
    explicit timed_clip_player(int clip_ms, QObject *parent = nullptr);
    void play(const QStringList &files, int volume_percent) override;
    void stop() override { m_timer.stop(); }
private:
    QTimer m_timer;
    int m_clip_ms;
};

class announcer : public QObject
{
    Q_OBJECT
    Q_PROPERTY(bool active READ is_active NOTIFY activeChanged)
public:
    using server_now_t = std::function<qint64()>;

    announcer(clip_player *player, const voice_pack_t *pack, server_now_t server_now_ms, QObject *parent = nullptr);

    void set_voice_settings(const voice_settings &s) { m_settings = s; }
    void set_stale_ms(int ms) { m_stale_ms = ms; }
    // Minimum time each call stays as "current", so a burst stays readable
    // even when there is nothing to play (mode none).
    void set_min_hold_ms(int ms) { m_min_hold_ms = ms; }
    void set_watchdog_ms(int ms) { m_watchdog.setInterval(ms); }

    void enqueue(const call_t &call);
    void clear();
    bool is_active() const { return m_active; }
    call_t current() const { return m_current; }
    int pending() const { return int(m_queue.size()); }

signals:
    void activeChanged(bool active);
    void started(const call_t &call);
    void finished(const call_t &call);
    void skipped(const call_t &call);

private:
    void start_next();
    void maybe_finish();
    void set_active(bool a);

    clip_player *m_player;
    const voice_pack_t *m_pack;
    server_now_t m_server_now;
    voice_settings m_settings;
    QQueue<call_t> m_queue;
    call_t m_current;
    bool m_active = false;
    bool m_playing = false;
    QTimer m_hold, m_watchdog;
    int m_stale_ms = 120000;
    int m_min_hold_ms = 2000;
};
