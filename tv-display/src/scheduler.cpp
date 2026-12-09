#include "scheduler.h"

#include <QJsonArray>
#include <QJsonObject>
#include <QUrl>

#include "log.h"

// ---------------------------------------------------------------- schedule

AdSchedule AdSchedule::fromJson(const QJsonValue &v, bool *always)
{
    AdSchedule s;
    *always = !v.isObject();
    if (*always)
        return s;
    const QJsonObject o = v.toObject();
    s.startDate = QDate::fromString(o.value(QLatin1String("startDate")).toString(), Qt::ISODate);
    s.endDate = QDate::fromString(o.value(QLatin1String("endDate")).toString(), Qt::ISODate);
    for (const QJsonValue &d : o.value(QLatin1String("daysOfWeek")).toArray())
        s.daysOfWeek.append(d.toInt());
    s.startTime = QTime::fromString(o.value(QLatin1String("startTime")).toString(), QStringLiteral("HH:mm"));
    s.endTime = QTime::fromString(o.value(QLatin1String("endTime")).toString(), QStringLiteral("HH:mm"));
    return s;
}

bool AdSchedule::matches(const QDateTime &now) const
{
    const QDate today = now.date();
    const QTime t = now.time();
    const bool hasWindow = startTime.isValid() || endTime.isValid();
    const QTime from = startTime.isValid() ? startTime : QTime(0, 0);
    const QTime to = endTime.isValid() ? endTime : QTime(23, 59, 59, 999);
    // A window like 22:00–02:00 crosses midnight: after midnight it belongs to yesterday's date.
    const bool crosses = hasWindow && endTime.isValid() && to < from;
    QDate day = today;
    if (hasWindow) {
        if (crosses) {
            if (t >= from) {
            } else if (t < to) {
                day = today.addDays(-1);
            } else {
                return false;
            }
        } else if (t < from || (endTime.isValid() ? t >= to : t > to)) {
            return false;
        }
    }
    if (startDate.isValid() && day < startDate)
        return false;
    if (endDate.isValid() && day > endDate)
        return false;
    if (!daysOfWeek.isEmpty() && !daysOfWeek.contains(day.dayOfWeek() % 7)) // Qt: Monday=1 … Sunday=7
        return false;
    return true;
}

// ---------------------------------------------------------------- playlist

ParsedPlaylist ParsedPlaylist::fromJson(const QJsonValue &v)
{
    ParsedPlaylist p;
    if (!v.isObject())
        return p;
    const QJsonObject o = v.toObject();
    p.isNull = false;
    p.id = o.value(QLatin1String("id")).toString();
    for (const QJsonValue &iv : o.value(QLatin1String("items")).toArray()) {
        const QJsonObject item = iv.toObject();
        const QJsonObject ad = item.value(QLatin1String("ad")).toObject();
        PlaylistEntry e;
        e.adId = ad.value(QLatin1String("id")).toString();
        e.sha256 = ad.value(QLatin1String("sha256")).toString();
        e.kind = ad.value(QLatin1String("kind")).toString();
        e.mimeType = ad.value(QLatin1String("mimeType")).toString();
        e.url = ad.value(QLatin1String("url")).toString();
        const int adDuration = ad.value(QLatin1String("durationSec")).toInt(10);
        e.durationSec = qMax(1, item.value(QLatin1String("durationSec")).toInt(adDuration));
        e.weight = qBound(1, item.value(QLatin1String("weight")).toInt(1), 10);
        e.schedule = AdSchedule::fromJson(item.value(QLatin1String("schedule")), &e.always);
        if (e.kind != QLatin1String("image") && e.kind != QLatin1String("video")) {
            qCWarning(lcAds).noquote() << "unsupported ad kind" << e.kind << "for" << e.adId << "(skipped)";
            continue;
        }
        p.items.append(e);
    }
    return p;
}

// ---------------------------------------------------------------- scheduler

PlaylistScheduler::PlaylistScheduler(Now now, IsCached cached, PathFor path, QObject *parent)
    : QObject(parent), m_now(std::move(now)), m_cached(std::move(cached)), m_path(std::move(path))
{
    m_timer.setSingleShot(true);
    connect(&m_timer, &QTimer::timeout, this, &PlaylistScheduler::advance);
}

QList<int> PlaylistScheduler::spread(const QList<int> &weights)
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

void PlaylistScheduler::setPlaylist(const QJsonValue &playlist)
{
    const ParsedPlaylist p = ParsedPlaylist::fromJson(playlist);
    if (m_current.isEmpty() || (m_active.isNull && p.isNull)) {
        // Nothing playing (placeholder): switch at once.
        m_active = p;
        m_hasPending = false;
        m_pending = {};
        qCInfo(lcAds).noquote() << "playlist switch" << (p.isNull ? QStringLiteral("(none)") : p.id);
        emit switched(p.id);
        rebuildCycle();
        advance();
        return;
    }
    m_pending = p;
    m_hasPending = true; // takes over at the end of the current item
}

bool PlaylistScheduler::playable(const PlaylistEntry &e) const
{
    return m_cached(e.sha256) && (e.always || e.schedule.matches(m_now()));
}

void PlaylistScheduler::rebuildCycle()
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

void PlaylistScheduler::advance()
{
    m_timer.stop();
    if (m_hasPending) {
        m_active = m_pending;
        m_pending = {};
        m_hasPending = false;
        qCInfo(lcAds).noquote() << "playlist switch" << (m_active.isNull ? QStringLiteral("(none)") : m_active.id);
        emit switched(m_active.id);
        rebuildCycle();
    }
    // Next playable entry of this cycle; at the end, start a new cycle (once).
    for (int pass = 0; pass < 2; ++pass) {
        while (++m_pos < m_cycle.size()) {
            const PlaylistEntry &e = m_active.items[m_cycle[m_pos]];
            if (!playable(e))
                continue;
            setCurrent({ { QStringLiteral("adId"), e.adId },
                         { QStringLiteral("kind"), e.kind },
                         { QStringLiteral("sha256"), e.sha256 },
                         { QStringLiteral("source"), QUrl::fromLocalFile(m_path(e.sha256)).toString() },
                         { QStringLiteral("durationSec"), e.durationSec },
                         { QStringLiteral("seq"), ++m_seq } }); // same ad twice in a row still restarts
            qCInfo(lcAds).noquote() << "play" << e.adId << e.sha256.left(8);
            // Images end on this timer; videos end on their own (AdPanel calls
            // advance()) and this timer is only a safety net.
            if (m_auto)
                m_timer.start(e.durationSec * 1000 + (e.kind == QLatin1String("video") ? 5000 : 0));
            return;
        }
        rebuildCycle();
        if (m_cycle.isEmpty())
            break;
    }
    // Nothing to play: placeholder, and look again later (schedules open, downloads end).
    setCurrent({});
    if (m_auto)
        m_timer.start(30000);
}

void PlaylistScheduler::onCacheReady()
{
    if (m_current.isEmpty())
        advance();
}

void PlaylistScheduler::setCurrent(const QVariantMap &c)
{
    if (c.isEmpty() && m_current.isEmpty())
        return;
    m_current = c;
    emit currentChanged();
}
