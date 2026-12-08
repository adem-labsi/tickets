#include "serverclock.h"

#include "log.h"

ServerClock::ServerClock(QObject *parent)
    : QObject(parent), m_localNow([] { return QDateTime::currentMSecsSinceEpoch(); })
{
}

void ServerClock::syncFromServerTime(const QDateTime &serverTime)
{
    if (!serverTime.isValid())
        return;
    setOffsetMs(serverTime.toMSecsSinceEpoch() - m_localNow());
}

void ServerClock::syncFromRoundTrip(const QDateTime &serverTime, qint64 sentAtMs, qint64 receivedAtMs)
{
    const qint64 rtt = receivedAtMs - sentAtMs;
    if (!serverTime.isValid())
        return;
    if (rtt < 0 || rtt >= 1000) {
        if (!m_synced) // better than the raw local clock
            setOffsetMs(serverTime.toMSecsSinceEpoch() - receivedAtMs);
        return; // otherwise keep the previous estimate
    }
    setOffsetMs(serverTime.toMSecsSinceEpoch() + rtt / 2 - receivedAtMs);
}

void ServerClock::setOffsetMs(qint64 offset)
{
    const bool changed = !m_synced || qAbs(offset - m_offset) > 500;
    m_offset = offset;
    m_synced = true;
    if (changed) {
        qCInfo(lcNet).noquote() << "clock offset" << offset << "ms";
        emit offsetChanged(offset);
    }
}
