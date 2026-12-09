#include "serverclock.h"

#include "log.h"

server_clock::server_clock(QObject *parent)
    : QObject(parent), m_local_now([] { return QDateTime::currentMSecsSinceEpoch(); })
{
}

void server_clock::sync_from_server_time(const QDateTime &server_time)
{
    if (!server_time.isValid())
        return;
    set_offset_ms(server_time.toMSecsSinceEpoch() - m_local_now());
}

void server_clock::sync_from_round_trip(const QDateTime &server_time, qint64 sent_at_ms, qint64 received_at_ms)
{
    const qint64 rtt = received_at_ms - sent_at_ms;
    if (!server_time.isValid())
        return;
    if (rtt < 0 || rtt >= 1000) {
        if (!m_synced) // better than the raw local clock
            set_offset_ms(server_time.toMSecsSinceEpoch() - received_at_ms);
        return; // otherwise keep the previous estimate
    }
    set_offset_ms(server_time.toMSecsSinceEpoch() + rtt / 2 - received_at_ms);
}

void server_clock::set_offset_ms(qint64 offset)
{
    const bool changed = !m_synced || qAbs(offset - m_offset) > 500;
    m_offset = offset;
    m_synced = true;
    if (changed) {
        qCInfo(lc_net).noquote() << "clock offset" << offset << "ms";
        emit offsetChanged(offset);
    }
}
