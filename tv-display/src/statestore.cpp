#include "statestore.h"

#include <algorithm>

#include <QSet>

#include "log.h"
#include "settingsdefaults.h"

static const QLatin1String k_id("id");

state_store::state_store(QObject *parent) : QObject(parent), m_playlist(QJsonValue::Null)
{
    recompute_settings();
}

static QString call_key(const call_t &c)
{
    return c.ticket_id + QLatin1Char('|') + c.called_at.toUTC().toString(Qt::ISODateWithMs);
}

void state_store::apply_live(const QJsonObject &live, bool announce)
{
    QSet<QString> before;
    for (const call_t &c : std::as_const(m_recent_calls))
        before.insert(call_key(c));
    const bool had_calls = !m_recent_calls.isEmpty();

    apply_state(live, true);

    if (had_calls && m_recent_calls.isEmpty()) {
        qCInfo(lc_state) << "day closed";
        emit day_closed();
    }
    if (announce) {
        // recent_calls is newest first; announce the new ones oldest first.
        for (auto it = m_recent_calls.crbegin(); it != m_recent_calls.crend(); ++it) {
            if (before.contains(call_key(*it)))
                continue;
            qCInfo(lc_state).noquote() << QStringLiteral("call %1 counter %2 (recall=%3)")
                                             .arg(it->number).arg(it->counter_number).arg(it->recall ? "true" : "false");
            emit called(*it);
        }
    }
    for (const QJsonValue &v : live.value(QLatin1String("commands")).toArray()) {
        const QJsonObject c = v.toObject();
        emit display_command(c.value(QLatin1String("command")).toString(), c.value(QLatin1String("args")).toObject().toVariantMap());
    }
    emit live_applied();
    emit changed();
}

void state_store::apply_state(const QJsonObject &d, bool live)
{
    m_branch = d.value(QLatin1String("branch")).toObject();

    m_services_raw = d.value(QLatin1String("services")).toArray();
    m_services.clear();
    for (const QJsonValue &v : std::as_const(m_services_raw))
        m_services.insert(v.toObject().value(k_id).toString(), v.toObject());

    m_counters.clear();
    for (const QJsonValue &v : d.value(QLatin1String("counters")).toArray())
        m_counters.insert(v.toObject().value(k_id).toString(), v.toObject());

    m_queues.clear();
    for (const QJsonValue &v : d.value(QLatin1String("queues")).toArray())
        m_queues.insert(v.toObject().value(QLatin1String("service_id")).toString(), v.toObject());

    m_recent_calls.clear();
    for (const QJsonValue &v : d.value(QLatin1String("recent_calls")).toArray())
        if (m_recent_calls.size() < max_recent_calls)
            m_recent_calls.append(call_t::from_recent_call(v.toObject()));

    m_display = d.value(QLatin1String("display")).toObject();
    const QJsonValue playlist = d.contains(QLatin1String("playlist")) ? d.value(QLatin1String("playlist"))
                                                                       : QJsonValue(QJsonValue::Null);
    const QJsonObject settings = d.value(QLatin1String("settings")).toObject();
    const bool settings_moved = !m_has_state || settings != m_branch_settings;
    m_branch_settings = settings;
    recompute_settings();

    m_has_state = true;
    if (!live)
        qCInfo(lc_state) << "loaded last state";
    else if (settings_moved)
        qCInfo(lc_state).noquote() << "settings applied layout=" + m_settings.value(QStringLiteral("display.layout")).toString();

    emit branchChanged();
    emit callsChanged();
    emit queuesChanged();
    if (settings_moved)
        emit settingsChanged();
    if (playlist != m_playlist) {
        m_playlist = playlist;
        emit playlistChanged(m_playlist);
    }
}

void state_store::recompute_settings()
{
    QVariantMap s = settings_defaults::for_display();
    for (auto it = m_branch_settings.begin(); it != m_branch_settings.end(); ++it)
        if (!it.value().isNull())
            s.insert(it.key(), it.value().toVariant());
    // The server already applies them, but a stale snapshot would not: be explicit.
    const QJsonObject overrides = m_display.value(QLatin1String("layout_overrides")).toObject();
    for (auto it = overrides.begin(); it != overrides.end(); ++it)
        if (!it.value().isNull())
            s.insert(it.key(), it.value().toVariant());
    m_settings = s;
}

QList<QJsonObject> state_store::services() const
{
    QList<QJsonObject> out;
    for (const QJsonValue &v : m_services_raw) {
        const QJsonObject s = v.toObject();
        if (s.value(QLatin1String("active")).toBool(true))
            out.append(s);
    }
    std::stable_sort(out.begin(), out.end(), [](const QJsonObject &a, const QJsonObject &b) {
        return a.value(QLatin1String("sort_order")).toInt() < b.value(QLatin1String("sort_order")).toInt();
    });
    return out;
}

QJsonObject state_store::to_json() const
{
    QJsonArray counters, queues, calls;
    for (const QJsonObject &c : m_counters)
        counters.append(c);
    for (const QJsonObject &q : m_queues)
        queues.append(q);
    for (const call_t &c : m_recent_calls)
        calls.append(c.to_recent_call());
    return { { QStringLiteral("branch"), m_branch },
             { QStringLiteral("services"), m_services_raw },
             { QStringLiteral("counters"), counters },
             { QStringLiteral("queues"), queues },
             { QStringLiteral("recent_calls"), calls },
             { QStringLiteral("settings"), m_branch_settings },
             { QStringLiteral("display"), m_display },
             { QStringLiteral("playlist"), m_playlist } };
}

bool state_store::from_json(const QJsonObject &o)
{
    if (!o.value(QLatin1String("branch")).isObject())
        return false;
    // Same shape as a /live answer. The next read replaces it entirely.
    apply_state(o, false);
    return true;
}
