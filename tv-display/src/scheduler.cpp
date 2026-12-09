#include "scheduler.h"

#include <QJsonArray>
#include <QJsonObject>
#include <QUrl>

#include "log.h"
#include "json_id.h"

// ---------------------------------------------------------------- schedule

ad_schedule ad_schedule::from_json(const QJsonValue &v, bool *always)
{
    ad_schedule s;
    *always = !v.isObject();
    if (*always)
        return s;
    const QJsonObject o = v.toObject();
    s.start_date = QDate::fromString(o.value(QLatin1String("start_date")).toString(), Qt::ISODate);
    s.end_date = QDate::fromString(o.value(QLatin1String("end_date")).toString(), Qt::ISODate);
    for (const QJsonValue &d : o.value(QLatin1String("days_of_week")).toArray())
        s.days_of_week.append(d.toInt());
    s.start_time = QTime::fromString(o.value(QLatin1String("start_time")).toString(), QStringLiteral("HH:mm"));
    s.end_time = QTime::fromString(o.value(QLatin1String("end_time")).toString(), QStringLiteral("HH:mm"));
    return s;
}

bool ad_schedule::matches(const QDateTime &now) const
{
    const QDate today = now.date();
    const QTime t = now.time();
    const bool has_window = start_time.isValid() || end_time.isValid();
    const QTime from = start_time.isValid() ? start_time : QTime(0, 0);
    const QTime to = end_time.isValid() ? end_time : QTime(23, 59, 59, 999);
    // A window like 22:00–02:00 crosses midnight: after midnight it belongs to yesterday's date.
    const bool crosses = has_window && end_time.isValid() && to < from;
    QDate day = today;
    if (has_window) {
        if (crosses) {
            if (t >= from) {
            } else if (t < to) {
                day = today.addDays(-1);
            } else {
                return false;
            }
        } else if (t < from || (end_time.isValid() ? t >= to : t > to)) {
            return false;
        }
    }
    if (start_date.isValid() && day < start_date)
        return false;
    if (end_date.isValid() && day > end_date)
        return false;
    if (!days_of_week.isEmpty() && !days_of_week.contains(day.dayOfWeek() % 7)) // Qt: Monday=1 … Sunday=7
        return false;
    return true;
}

// ---------------------------------------------------------------- playlist

parsed_playlist parsed_playlist::from_json(const QJsonValue &v)
{
    parsed_playlist p;
    if (!v.isObject())
        return p;
    const QJsonObject o = v.toObject();
    p.is_null = false;
    p.id = id_text(o, QLatin1String("id"));
    for (const QJsonValue &iv : o.value(QLatin1String("items")).toArray()) {
        const QJsonObject item = iv.toObject();
        const QJsonObject ad = item.value(QLatin1String("ad")).toObject();
        playlist_entry e;
        e.ad_id = id_text(ad, QLatin1String("id"));
        e.sha256 = ad.value(QLatin1String("sha256")).toString();
        e.kind = ad.value(QLatin1String("kind")).toString();
        e.mime_type = ad.value(QLatin1String("mime_type")).toString();
        e.url = ad.value(QLatin1String("url")).toString();
        const int ad_duration = ad.value(QLatin1String("duration_sec")).toInt(10);
        e.duration_sec = qMax(1, item.value(QLatin1String("duration_sec")).toInt(ad_duration));
        e.weight = qBound(1, item.value(QLatin1String("weight")).toInt(1), 10);
        e.schedule = ad_schedule::from_json(item.value(QLatin1String("schedule")), &e.always);
        if (e.kind != QLatin1String("image") && e.kind != QLatin1String("video")) {
            qCWarning(lc_ads).noquote() << "unsupported ad kind" << e.kind << "for" << e.ad_id << "(skipped)";
            continue;
        }
        p.items.append(e);
    }
    return p;
}

// ---------------------------------------------------------------- scheduler

playlist_scheduler::playlist_scheduler(now_t now, is_cached cached, path_for_t path, QObject *parent)
    : QObject(parent), m_now(std::move(now)), m_cached(std::move(cached)), m_path(std::move(path))
{
    m_timer.setSingleShot(true);
    connect(&m_timer, &QTimer::timeout, this, &playlist_scheduler::advance);
}

QList<int> playlist_scheduler::spread(const QList<int> &weights)
{
    QList<int> out;
    int total = 0;
    for (int w : weights)
        total += w;
    QList<int> current(weights.size(), 0);
    for (int step = 0; step < total; ++step) {
        int best = -1;
        for (int i = 0; i < weights.size(); ++i) {
            current[i] += weights[i];
            if (best < 0 || current[i] > current[best])
                best = i;
        }
        current[best] -= total;
        out.append(best);
    }
    return out;
}

void playlist_scheduler::set_playlist(const QJsonValue &playlist)
{
    const parsed_playlist p = parsed_playlist::from_json(playlist);
    if (m_current.isEmpty() || (m_active.is_null && p.is_null)) {
        // Nothing playing (placeholder): switch at once.
        m_active = p;
        m_has_pending = false;
        m_pending = {};
        qCInfo(lc_ads).noquote() << "playlist switch" << (p.is_null ? QStringLiteral("(none)") : p.id);
        emit switched(p.id);
        rebuild_cycle();
        advance();
        return;
    }
    m_pending = p;
    m_has_pending = true; // takes over at the end of the current item
}

bool playlist_scheduler::playable(const playlist_entry &e) const
{
    return m_cached(e.sha256) && (e.always || e.schedule.matches(m_now()));
}

void playlist_scheduler::rebuild_cycle()
{
    QList<int> idx, weights;
    for (int i = 0; i < m_active.items.size(); ++i) {
        if (playable(m_active.items[i])) {
            idx.append(i);
            weights.append(m_active.items[i].weight);
        }
    }
    m_cycle.clear();
    for (int k : spread(weights))
        m_cycle.append(idx[k]);
    m_pos = -1;
}

void playlist_scheduler::advance()
{
    m_timer.stop();
    if (m_has_pending) {
        m_active = m_pending;
        m_pending = {};
        m_has_pending = false;
        qCInfo(lc_ads).noquote() << "playlist switch" << (m_active.is_null ? QStringLiteral("(none)") : m_active.id);
        emit switched(m_active.id);
        rebuild_cycle();
    }
    // Next playable entry of this cycle; at the end, start a new cycle (once).
    for (int pass = 0; pass < 2; ++pass) {
        while (++m_pos < m_cycle.size()) {
            const playlist_entry &e = m_active.items[m_cycle[m_pos]];
            if (!playable(e))
                continue;
            set_current({ { QStringLiteral("ad_id"), e.ad_id },
                         { QStringLiteral("kind"), e.kind },
                         { QStringLiteral("sha256"), e.sha256 },
                         { QStringLiteral("source"), QUrl::fromLocalFile(m_path(e.sha256)).toString() },
                         { QStringLiteral("duration_sec"), e.duration_sec },
                         { QStringLiteral("seq"), ++m_seq } }); // same ad twice in a row still restarts
            qCInfo(lc_ads).noquote() << "play" << e.ad_id << e.sha256.left(8);
            // Images end on this timer; videos end on their own (AdPanel calls
            // advance()) and this timer is only a safety net.
            if (m_auto)
                m_timer.start(e.duration_sec * 1000 + (e.kind == QLatin1String("video") ? 5000 : 0));
            return;
        }
        rebuild_cycle();
        if (m_cycle.isEmpty())
            break;
    }
    // Nothing to play: placeholder, and look again later (schedules open, downloads end).
    set_current({});
    if (m_auto)
        m_timer.start(30000);
}

void playlist_scheduler::on_cache_ready()
{
    if (m_current.isEmpty())
        advance();
}

void playlist_scheduler::set_current(const QVariantMap &c)
{
    if (c.isEmpty() && m_current.isEmpty())
        return;
    m_current = c;
    emit currentChanged();
}
