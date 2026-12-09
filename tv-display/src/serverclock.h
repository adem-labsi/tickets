#pragma once
// There is no NTP: the server clock is the only reference. The offset is taken
// from server_time in each GET /live answer, corrected by half the round trip.
// Used for the on-screen clock, ad schedules and stale calls.
#include <QDateTime>
#include <QObject>
#include <functional>

class server_clock : public QObject
{
    Q_OBJECT
public:
    using local_now_t = std::function<qint64()>; // ms since epoch

    explicit server_clock(QObject *parent = nullptr);
    void set_local_now(local_now_t f) { m_local_now = std::move(f); }

    // Server time with no round trip known: taken as is.
    void sync_from_server_time(const QDateTime &server_time);
    // sent_at_ms / received_at_ms are local times of the request and its answer. A slow round trip
    // gives a poor estimate: it is used only while the clock has never been set.
    void sync_from_round_trip(const QDateTime &server_time, qint64 sent_at_ms, qint64 received_at_ms);
    void set_offset_ms(qint64 offset);

    qint64 offset_ms() const { return m_offset; }
    bool synced() const { return m_synced; }
    qint64 now_ms() const { return m_local_now() + m_offset; }
    QDateTime now() const { return QDateTime::fromMSecsSinceEpoch(now_ms()); } // local time zone
    qint64 local_now_ms() const { return m_local_now(); }

signals:
    void offsetChanged(qint64 offset_ms);

private:
    local_now_t m_local_now;
    qint64 m_offset = 0;
    bool m_synced = false;
};
