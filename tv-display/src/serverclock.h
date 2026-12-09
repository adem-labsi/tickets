#pragma once
// There is no NTP: the server clock is the only reference. The offset is taken
// from serverTime in each GET /live answer, corrected by half the round trip.
// Used for the on-screen clock, ad schedules and stale calls.
#include <QDateTime>
#include <QObject>
#include <functional>

class ServerClock : public QObject
{
    Q_OBJECT
public:
    using LocalNow = std::function<qint64()>; // ms since epoch

    explicit ServerClock(QObject *parent = nullptr);
    void setLocalNow(LocalNow f) { m_localNow = std::move(f); }

    // Server time with no round trip known: taken as is.
    void syncFromServerTime(const QDateTime &serverTime);
    // sentAtMs / receivedAtMs are local times of the request and its answer. A slow round trip
    // gives a poor estimate: it is used only while the clock has never been set.
    void syncFromRoundTrip(const QDateTime &serverTime, qint64 sentAtMs, qint64 receivedAtMs);
    void setOffsetMs(qint64 offset);

    qint64 offsetMs() const { return m_offset; }
    bool synced() const { return m_synced; }
    qint64 nowMs() const { return m_localNow() + m_offset; }
    QDateTime now() const { return QDateTime::fromMSecsSinceEpoch(nowMs()); } // local time zone
    qint64 localNowMs() const { return m_localNow(); }

signals:
    void offsetChanged(qint64 offsetMs);

private:
    LocalNow m_localNow;
    qint64 m_offset = 0;
    bool m_synced = false;
};
