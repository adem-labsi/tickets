#include "statestore.h"

#include <algorithm>

#include <QSet>

#include "log.h"
#include "settingsdefaults.h"

static const QLatin1String kId("id");

StateStore::StateStore(QObject *parent) : QObject(parent), m_playlist(QJsonValue::Null)
{
    recomputeSettings();
}

static QString callKey(const Call &c)
{
    return c.ticketId + QLatin1Char('|') + c.calledAt.toUTC().toString(Qt::ISODateWithMs);
}

void StateStore::applyLive(const QJsonObject &live, bool announce)
{
    QSet<QString> before;
    for (const Call &c : std::as_const(m_recentCalls))
        before.insert(callKey(c));
    const bool hadCalls = !m_recentCalls.isEmpty();

    applyState(live, true);

    if (hadCalls && m_recentCalls.isEmpty()) {
        qCInfo(lcState) << "day closed";
        emit dayClosed();
    }
    if (announce) {
        // recentCalls is newest first; announce the new ones oldest first.
        for (auto it = m_recentCalls.crbegin(); it != m_recentCalls.crend(); ++it) {
            if (before.contains(callKey(*it)))
                continue;
            qCInfo(lcState).noquote() << QStringLiteral("call %1 counter %2 (recall=%3)")
                                             .arg(it->number).arg(it->counterNumber).arg(it->recall ? "true" : "false");
            emit called(*it);
        }
    }
    for (const QJsonValue &v : live.value(QLatin1String("commands")).toArray()) {
        const QJsonObject c = v.toObject();
        emit displayCommand(c.value(QLatin1String("command")).toString(), c.value(QLatin1String("args")).toObject().toVariantMap());
    }
    emit liveApplied();
    emit changed();
}

void StateStore::applyState(const QJsonObject &d, bool live)
{
    m_branch = d.value(QLatin1String("branch")).toObject();

    m_servicesRaw = d.value(QLatin1String("services")).toArray();
    m_services.clear();
    for (const QJsonValue &v : std::as_const(m_servicesRaw))
        m_services.insert(v.toObject().value(kId).toString(), v.toObject());

    m_counters.clear();
    for (const QJsonValue &v : d.value(QLatin1String("counters")).toArray())
        m_counters.insert(v.toObject().value(kId).toString(), v.toObject());

    m_queues.clear();
    for (const QJsonValue &v : d.value(QLatin1String("queues")).toArray())
        m_queues.insert(v.toObject().value(QLatin1String("serviceId")).toString(), v.toObject());

    m_recentCalls.clear();
    for (const QJsonValue &v : d.value(QLatin1String("recentCalls")).toArray())
        if (m_recentCalls.size() < MaxRecentCalls)
            m_recentCalls.append(Call::fromRecentCall(v.toObject()));

    m_display = d.value(QLatin1String("display")).toObject();
    const QJsonValue playlist = d.contains(QLatin1String("playlist")) ? d.value(QLatin1String("playlist"))
                                                                       : QJsonValue(QJsonValue::Null);
    const QJsonObject settings = d.value(QLatin1String("settings")).toObject();
    const bool settingsMoved = !m_hasState || settings != m_branchSettings;
    m_branchSettings = settings;
    recomputeSettings();

    m_hasState = true;
    if (!live)
        qCInfo(lcState) << "loaded last state";
    else if (settingsMoved)
        qCInfo(lcState).noquote() << "settings applied layout=" + m_settings.value(QStringLiteral("display.layout")).toString();

    emit branchChanged();
    emit callsChanged();
    emit queuesChanged();
    if (settingsMoved)
        emit settingsChanged();
    if (playlist != m_playlist) {
        m_playlist = playlist;
        emit playlistChanged(m_playlist);
    }
}

void StateStore::recomputeSettings()
{
    QVariantMap s = SettingsDefaults::forDisplay();
    for (auto it = m_branchSettings.begin(); it != m_branchSettings.end(); ++it)
        if (!it.value().isNull())
            s.insert(it.key(), it.value().toVariant());
    // The server already applies them, but a stale snapshot would not: be explicit.
    const QJsonObject overrides = m_display.value(QLatin1String("layoutOverrides")).toObject();
    for (auto it = overrides.begin(); it != overrides.end(); ++it)
        if (!it.value().isNull())
            s.insert(it.key(), it.value().toVariant());
    m_settings = s;
}

QList<QJsonObject> StateStore::services() const
{
    QList<QJsonObject> out;
    for (const QJsonValue &v : m_servicesRaw) {
        const QJsonObject s = v.toObject();
        if (s.value(QLatin1String("active")).toBool(true))
            out.append(s);
    }
    std::stable_sort(out.begin(), out.end(), [](const QJsonObject &a, const QJsonObject &b) {
        return a.value(QLatin1String("sortOrder")).toInt() < b.value(QLatin1String("sortOrder")).toInt();
    });
    return out;
}

QJsonObject StateStore::toJson() const
{
    QJsonArray counters, queues, calls;
    for (const QJsonObject &c : m_counters)
        counters.append(c);
    for (const QJsonObject &q : m_queues)
        queues.append(q);
    for (const Call &c : m_recentCalls)
        calls.append(c.toRecentCall());
    return { { QStringLiteral("branch"), m_branch },
             { QStringLiteral("services"), m_servicesRaw },
             { QStringLiteral("counters"), counters },
             { QStringLiteral("queues"), queues },
             { QStringLiteral("recentCalls"), calls },
             { QStringLiteral("settings"), m_branchSettings },
             { QStringLiteral("display"), m_display },
             { QStringLiteral("playlist"), m_playlist } };
}

bool StateStore::fromJson(const QJsonObject &o)
{
    if (!o.value(QLatin1String("branch")).isObject())
        return false;
    // Same shape as a /live answer. The next read replaces it entirely.
    applyState(o, false);
    return true;
}
