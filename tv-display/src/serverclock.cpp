#include "serverclock.h"

#include "log.h"

ServerClock::ServerClock(QObject *parent)
    : QObject(parent), m_localNow([] { return QDateTime::currentMSecsSinceEpoch(); })
{
}

void ServerClock::syncFromSnapshot(const QDateTime &serverTime)
{
    if (!serverTime.isValid())
        return;
    setOffsetMs(serverTime.toMSecsSinceEpoch() - m_localNow());
}

void ServerClock::syncFromPong(const QDateTime &serverTime, qint64 sentAtMs, qint64 receivedAtMs)
{
    const qint64 rtt = receivedAtMs - sentAtMs;
    if (!serverTime.isValid() || rtt < 0 || rtt >= 1000)
        return; // a slow round trip gives a poor estimate: keep the previous one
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
