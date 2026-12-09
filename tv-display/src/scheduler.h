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

struct ad_schedule
{
    QDate start_date, end_date;   // invalid = open
    QList<int> days_of_week;      // 0 = Sunday; empty = every day
    QTime start_time, end_time;   // invalid = whole day
    bool matches(const QDateTime &local_now) const;
    static ad_schedule from_json(const QJsonValue &v, bool *always);
};

struct playlist_entry
{
    QString ad_id, sha256, kind, mime_type, url;
    int duration_sec = 10;
    int weight = 1;
    bool always = true;
    ad_schedule schedule;
};

struct parsed_playlist
{
    QString id;
    QList<playlist_entry> items;
    bool is_null = true;
    static parsed_playlist from_json(const QJsonValue &v);
};

class playlist_scheduler : public QObject
{
    Q_OBJECT
public:
    using now_t = std::function<QDateTime()>;
    using is_cached = std::function<bool(const QString &sha)>;
    using path_for_t = std::function<QString(const QString &sha)>;

    playlist_scheduler(now_t now, is_cached cached, path_for_t path, QObject *parent = nullptr);

    // Spread order for weights, e.g. {3,1} → 0,0,1,0 (each index weight times).
    static QList<int> spread(const QList<int> &weights);

    void set_playlist(const QJsonValue &playlist);
    parsed_playlist active() const { return m_active; }
    parsed_playlist pending() const { return m_pending; }
    bool has_pending() const { return m_has_pending; }

    // The current item: {ad_id, kind, source (file URL), duration_sec, sha256}; empty = placeholder.
    QVariantMap current() const { return m_current; }

    // Moves to the next item (end of an image's time, end of a video).
    void advance();
    // A file became available: start playing if we show the placeholder.
    void on_cache_ready();
    // Timers drive images and the placeholder re-check; off in unit tests.
    void set_auto_advance(bool on) { m_auto = on; }

signals:
    void currentChanged();
    void switched(const QString &playlist_id); // pending became active

private:
    void rebuild_cycle();
    bool playable(const playlist_entry &e) const;
    void set_current(const QVariantMap &c);

    now_t m_now;
    is_cached m_cached;
    path_for_t m_path;
    parsed_playlist m_active, m_pending;
    bool m_has_pending = false;
    QList<int> m_cycle;
    int m_pos = -1;
    int m_seq = 0;
    QVariantMap m_current;
    QTimer m_timer;
    bool m_auto = true;
};
