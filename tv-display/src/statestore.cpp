#include "statestore.h"

#include <algorithm>

#include "log.h"
#include "settingsdefaults.h"

static const QLatin1String kId("id");
static const QLatin1String kData("data");
static const QLatin1String kType("type");

StateStore::StateStore(QObject *parent) : QObject(parent), m_playlist(QJsonValue::Null)
{
    recomputeSettings();
}

bool StateStore::handleMessage(const QJsonObject &msg)
{
    const QString type = msg.value(kType).toString();
    const QJsonObject data = msg.value(kData).toObject();

    if (type == QLatin1String("snapshot")) {
        applySnapshot(data);
        return true;
    }

    // Targeted messages: no id, only for one display.
    if (type == QLatin1String("playlist.changed") || type == QLatin1String("display.command")) {
        if (data.value(QLatin1String("displayId")).toString() != displayId()) {
            qCDebug(lcState).noquote() << type << "for another display ignored";
            return false;
        }
        if (type == QLatin1String("playlist.changed")) {
            m_playlist = data.value(QLatin1String("playlist"));
            emit playlistChanged(m_playlist);
            emit changed();
        } else {
            emit displayCommand(data.value(QLatin1String("command")).toString(),
                                data.value(QLatin1String("args")).toObject().toVariantMap());
        }
        return true;
    }

    if (!msg.contains(kId)) {
        qCDebug(lcState).noquote() << "message" << type << "without id ignored";
        return false;
    }
    if (!m_hasState) {
        qCDebug(lcState).noquote() << "event" << type << "before any snapshot ignored";
        return false;
    }
    const qint64 id = msg.value(kId).toInteger();
    if (id <= m_lastEventId) {
        qCInfo(lcState).noquote() << QStringLiteral("event %1 id=%2 ignored (old)").arg(type).arg(id);
        return false;
    }
    // Ids are shared by every branch of a server, so gaps are normal.
    m_lastEventId = id;
    applyEvent(type, data);
    emit changed();
    return true;
}

void StateStore::applySnapshot(const QJsonObject &d, bool live)
{
    m_lastEventId = d.value(QLatin1String("lastEventId")).toInteger();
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
        m_recentCalls.append(Call::fromRecentCall(v.toObject()));

    m_display = d.value(QLatin1String("display")).toObject();
    const QJsonValue playlist = d.contains(QLatin1String("playlist")) ? d.value(QLatin1String("playlist"))
                                                                       : QJsonValue(QJsonValue::Null);
    m_branchSettings = d.value(QLatin1String("settings")).toObject();
    recomputeSettings();

    m_hasState = true;
    m_resyncPending = false;
    if (live)
        qCInfo(lcNet).noquote() << QStringLiteral("online, snapshot lastEventId=%1 layout=%2")
                                       .arg(m_lastEventId)
                                       .arg(m_settings.value(QStringLiteral("display.layout")).toString());
    else
        qCInfo(lcState).noquote() << "loaded last state lastEventId=" + QString::number(m_lastEventId);

    emit branchChanged();
    emit callsChanged();
    emit queuesChanged();
    emit settingsChanged();
    if (playlist != m_playlist) {
        m_playlist = playlist;
        emit playlistChanged(m_playlist);
    }
    if (live) {
        emit snapshotApplied(QDateTime::fromString(d.value(QLatin1String("serverTime")).toString(), Qt::ISODateWithMs));
        emit changed();
    }
}

void StateStore::applyEvent(const QString &type, const QJsonObject &data)
{
    if (type == QLatin1String("ticket.called") || type == QLatin1String("ticket.recalled")) {
        const Call c = Call::fromEvent(data, type == QLatin1String("ticket.recalled"));
        if (!m_services.contains(c.serviceId))
            requestResync(QStringLiteral("unknown service ") + c.serviceId);
        qCInfo(lcState).noquote() << QStringLiteral("call %1 counter %2 (recall=%3)")
                                         .arg(c.number).arg(c.counterNumber).arg(c.recall ? "true" : "false");
        addCall(c);
        emit called(c);
    } else if (type == QLatin1String("queue.updated")) {
        const QJsonObject q = data.value(QLatin1String("queue")).toObject();
        const QString sid = q.value(QLatin1String("serviceId")).toString();
        if (!m_services.contains(sid))
            requestResync(QStringLiteral("unknown service ") + sid);
        m_queues.insert(sid, q);
        emit queuesChanged();
    } else if (type == QLatin1String("counter.updated")) {
        const QJsonObject c = data.value(QLatin1String("counter")).toObject();
        m_counters.insert(c.value(kId).toString(), c);
    } else if (type == QLatin1String("settings.changed")) {
        setBranchSettings(data.value(QLatin1String("effective")).toObject());
    } else if (type == QLatin1String("day.closed")) {
        qCInfo(lcState).noquote() << "day closed" << data.value(QLatin1String("date")).toString();
        m_recentCalls.clear();
        for (auto it = m_queues.begin(); it != m_queues.end(); ++it)
            it->insert(QStringLiteral("lastCall"), QJsonValue::Null);
        emit callsChanged();
        emit queuesChanged();
        emit dayClosed();
    }
    // Other ticket.* events: queues arrive through queue.updated.
}

void StateStore::addCall(const Call &c)
{
    m_recentCalls.prepend(c);
    while (m_recentCalls.size() > MaxRecentCalls)
        m_recentCalls.removeLast();
    emit callsChanged();
}

void StateStore::setBranchSettings(const QJsonObject &effective)
{
    m_branchSettings = effective;
    recomputeSettings();
    qCInfo(lcState).noquote() << "settings applied layout=" + m_settings.value(QStringLiteral("display.layout")).toString();
    emit settingsChanged();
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

void StateStore::requestResync(const QString &why)
{
    if (m_resyncPending)
        return;
    m_resyncPending = true;
    qCWarning(lcState).noquote() << why << "- asking for a fresh snapshot";
    emit resyncNeeded();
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
    return { { QStringLiteral("lastEventId"), m_lastEventId },
             { QStringLiteral("branch"), m_branch },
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
    if (!o.contains(QLatin1String("branch")) || !o.contains(QLatin1String("lastEventId")))
        return false;
    // Same shape as a snapshot's data. The next live snapshot replaces it entirely.
    applySnapshot(o, false);
    return true;
}
