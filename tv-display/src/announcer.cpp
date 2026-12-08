#include "announcer.h"

#include "log.h"

TimedClipPlayer::TimedClipPlayer(int clipMs, QObject *parent) : ClipPlayer(parent), m_clipMs(clipMs)
{
    m_timer.setSingleShot(true);
    connect(&m_timer, &QTimer::timeout, this, &ClipPlayer::finished);
}

void TimedClipPlayer::play(const QStringList &files, int)
{
    m_timer.start(int(files.size()) * m_clipMs);
}

Announcer::Announcer(ClipPlayer *player, const VoicePack *pack, ServerNow serverNowMs, QObject *parent)
    : QObject(parent), m_player(player), m_pack(pack), m_serverNow(std::move(serverNowMs))
{
    m_hold.setSingleShot(true);
    connect(&m_hold, &QTimer::timeout, this, &Announcer::maybeFinish);
    // A clip that never ends (broken file, audio device gone) must not block the queue.
    m_watchdog.setSingleShot(true);
    m_watchdog.setInterval(60000);
    connect(&m_watchdog, &QTimer::timeout, this, [this] {
        qCWarning(lcVoice) << "announcement did not finish in time, skipping";
        m_player->stop();
        m_playing = false;
        maybeFinish();
    });
    connect(m_player, &ClipPlayer::finished, this, [this] {
        if (!m_playing)
            return;
        m_playing = false;
        m_watchdog.stop();
        maybeFinish();
    });
}

void Announcer::enqueue(const Call &call)
{
    m_queue.enqueue(call);
    if (!m_active)
        startNext();
}

void Announcer::clear()
{
    m_queue.clear();
    m_player->stop();
    m_hold.stop();
    m_watchdog.stop();
    m_playing = false;
    m_current = {};
    setActive(false);
}

void Announcer::startNext()
{
    while (!m_queue.isEmpty()) {
        const Call c = m_queue.dequeue();
        const qint64 age = c.calledAt.isValid() ? m_serverNow() - c.calledAt.toMSecsSinceEpoch() : 0;
        if (age > m_staleMs) {
            qCInfo(lcVoice).noquote() << QStringLiteral("announce skipped %1 (stale)").arg(c.number);
            emit skipped(c);
            continue;
        }
        m_current = c;
        setActive(true);
        qCInfo(lcVoice).noquote() << QStringLiteral("announce start %1 counter %2").arg(c.number).arg(c.counterNumber);
        emit started(c);
        const QStringList files = m_pack ? m_pack->sequenceFor(c.number, c.counterNumber, m_settings) : QStringList();
        m_hold.start(m_minHoldMs);
        m_playing = !files.isEmpty();
        if (m_playing) {
            m_watchdog.start();
            m_player->play(files, m_settings.volume);
        }
        return;
    }
    setActive(false);
}

void Announcer::maybeFinish()
{
    if (!m_active || m_playing || m_hold.isActive())
        return;
    qCInfo(lcVoice).noquote() << QStringLiteral("announce end %1").arg(m_current.number);
    emit finished(m_current);
    startNext();
}

void Announcer::setActive(bool a)
{
    if (m_active == a)
        return;
    m_active = a;
    emit activeChanged(a);
}
