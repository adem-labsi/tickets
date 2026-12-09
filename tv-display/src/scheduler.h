#pragma once
// Decides which ad plays now (research R9).
// Each cycle plays every in-schedule, cached item `weight` times, spread out
// (smooth weighted round-robin). A new playlist takes over at the end of the
// current item. Times are server-corrected local times.
#include <QDate>
#include <QDateTime>
#include <QJsonValue>
#include <QList>
#include <QObject>
#include <QSet>
#include <QTime>
#include <QTimer>
#include <QVariantMap>
#include <functional>

struct AdSchedule
{
    QDate startDate, endDate;   // invalid = open
    QList<int> daysOfWeek;      // 0 = Sunday; empty = every day
    QTime startTime, endTime;   // invalid = whole day
    bool matches(const QDateTime &localNow) const;
    static AdSchedule fromJson(const QJsonValue &v, bool *always);
};

struct PlaylistEntry
{
    QString adId, sha256, kind, mimeType, url;
    int durationSec = 10;
    int weight = 1;
    bool always = true;
    AdSchedule schedule;
};

struct ParsedPlaylist
{
    QString id;
    QList<PlaylistEntry> items;
    bool isNull = true;
    static ParsedPlaylist fromJson(const QJsonValue &v);
};

class PlaylistScheduler : public QObject
{
    Q_OBJECT
public:
    using Now = std::function<QDateTime()>;
    using IsCached = std::function<bool(const QString &sha)>;
    using PathFor = std::function<QString(const QString &sha)>;

    PlaylistScheduler(Now now, IsCached cached, PathFor path, QObject *parent = nullptr);

    // Spread order for weights, e.g. {3,1} → 0,0,1,0 (each index weight times).
    static QList<int> spread(const QList<int> &weights);

    void setPlaylist(const QJsonValue &playlist);
    ParsedPlaylist active() const { return m_active; }
    ParsedPlaylist pending() const { return m_pending; }
    bool hasPending() const { return m_hasPending; }

    // The current item: {adId, kind, source (file URL), durationSec, sha256}; empty = placeholder.
    QVariantMap current() const { return m_current; }

    // Moves to the next item (end of an image's time, end of a video).
    void advance();
    // A file became available: start playing if we show the placeholder.
    void onCacheReady();
    // Timers drive images and the placeholder re-check; off in unit tests.
    void setAutoAdvance(bool on) { m_auto = on; }

signals:
    void currentChanged();
    void switched(const QString &playlistId); // pending became active

private:
    void rebuildCycle();
    bool playable(const PlaylistEntry &e) const;
    void setCurrent(const QVariantMap &c);

    Now m_now;
    IsCached m_cached;
    PathFor m_path;
    ParsedPlaylist m_active, m_pending;
    bool m_hasPending = false;
    QList<int> m_cycle;
    int m_pos = -1;
    int m_seq = 0;
    QVariantMap m_current;
    QTimer m_timer;
    bool m_auto = true;
};
