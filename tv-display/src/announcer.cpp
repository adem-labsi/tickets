#include "announcer.h"

#include "log.h"

timed_clip_player::timed_clip_player(int clip_ms, QObject *parent) : clip_player(parent), m_clip_ms(clip_ms)
{
    m_timer.setSingleShot(true);
    connect(&m_timer, &QTimer::timeout, this, &clip_player::finished);
}

void timed_clip_player::play(const QStringList &files, int)
{
    m_timer.start(int(files.size()) * m_clip_ms);
}

announcer::announcer(clip_player *player, const voice_pack_t *pack, server_now_t server_now_ms, QObject *parent)
    : QObject(parent), m_player(player), m_pack(pack), m_server_now(std::move(server_now_ms))
{
    m_hold.setSingleShot(true);
    connect(&m_hold, &QTimer::timeout, this, &announcer::maybe_finish);
    // A clip that never ends (broken file, audio device gone) must not block the queue.
    m_watchdog.setSingleShot(true);
    m_watchdog.setInterval(60000);
    connect(&m_watchdog, &QTimer::timeout, this, [this] {
        qCWarning(lc_voice) << "announcement did not finish in time, skipping";
        m_player->stop();
        m_playing = false;
        maybe_finish();
    });
    connect(m_player, &clip_player::finished, this, [this] {
        if (!m_playing)
            return;
        m_playing = false;
        m_watchdog.stop();
        maybe_finish();
    });
}

void announcer::enqueue(const call_t &call)
{
    m_queue.enqueue(call);
    if (!m_active)
        start_next();
}

void announcer::clear()
{
    m_queue.clear();
    m_player->stop();
    m_hold.stop();
    m_watchdog.stop();
    m_playing = false;
    m_current = {};
    set_active(false);
}

void announcer::start_next()
{
    while (!m_queue.isEmpty()) {
        const call_t c = m_queue.dequeue();
        const qint64 age = c.called_at.isValid() ? m_server_now() - c.called_at.toMSecsSinceEpoch() : 0;
        if (age > m_stale_ms) {
            qCInfo(lc_voice).noquote() << QStringLiteral("announce skipped %1 (stale)").arg(c.number);
            emit skipped(c);
            continue;
        }
        m_current = c;
        set_active(true);
        qCInfo(lc_voice).noquote() << QStringLiteral("announce start %1 counter %2").arg(c.number).arg(c.counter_number);
        emit started(c);
        const QStringList files = m_pack ? m_pack->sequence_for(c.number, c.counter_number, m_settings) : QStringList();
        m_hold.start(m_min_hold_ms);
        m_playing = !files.isEmpty();
        if (m_playing) {
            m_watchdog.start();
            m_player->play(files, m_settings.volume);
        }
        return;
    }
    set_active(false);
}

void announcer::maybe_finish()
{
    if (!m_active || m_playing || m_hold.isActive())
        return;
    qCInfo(lc_voice).noquote() << QStringLiteral("announce end %1").arg(m_current.number);
    emit finished(m_current);
    start_next();
}

void announcer::set_active(bool a)
{
    if (m_active == a)
        return;
    m_active = a;
    emit activeChanged(a);
}
