#include "models.h"

#include "statestore.h"

variant_list_model::variant_list_model(const QStringList &roles, QObject *parent)
    : QAbstractListModel(parent), m_roles(roles)
{
}

int variant_list_model::rowCount(const QModelIndex &parent) const
{
    return parent.isValid() ? 0 : int(m_rows.size());
}

QVariant variant_list_model::data(const QModelIndex &index, int role) const
{
    const int r = role - Qt::UserRole;
    if (!index.isValid() || index.row() >= m_rows.size() || r < 0 || r >= m_roles.size())
        return {};
    return m_rows.at(index.row()).toMap().value(m_roles.at(r));
}

QHash<int, QByteArray> variant_list_model::roleNames() const
{
    QHash<int, QByteArray> names;
    for (int i = 0; i < m_roles.size(); ++i)
        names.insert(Qt::UserRole + i, m_roles.at(i).toUtf8());
    return names;
}

void variant_list_model::set_rows(const QVariantList &rows)
{
    if (rows == m_rows)
        return;
    const bool count_change = rows.size() != m_rows.size();
    beginResetModel();
    m_rows = rows;
    endResetModel();
    if (count_change)
        emit countChanged();
}

static QVariantMap service_info(const QJsonObject &s)
{
    return { { QStringLiteral("service_id"), s.value(QLatin1String("id")).toString() },
             { QStringLiteral("letter"), s.value(QLatin1String("code")).toString() },
             { QStringLiteral("service_name"), s.value(QLatin1String("name")).toObject().toVariantMap() },
             { QStringLiteral("service_color"), s.value(QLatin1String("color")).toString() } };
}

static void add_call(QVariantMap &row, const call_t &c)
{
    row.insert(QStringLiteral("number"), c.number);
    row.insert(QStringLiteral("counter_number"), c.counter_number);
    row.insert(QStringLiteral("recall"), c.recall);
    row.insert(QStringLiteral("ticket_id"), c.ticket_id);
}

QVariantList rows::calls(const state_store &store)
{
    QVariantList rows;
    const QVariantMap s = store.settings();
    if (s.value(QStringLiteral("display.recent_calls_mode")).toString() == QLatin1String("global")) {
        const int n = qBound(1, s.value(QStringLiteral("display.recent_calls_count"), 5).toInt(), 10);
        for (const call_t &c : store.recent_calls()) {
            if (rows.size() >= n)
                break;
            QVariantMap row = service_info(store.service(c.service_id));
            row.insert(QStringLiteral("service_id"), c.service_id);
            add_call(row, c);
            rows.append(row);
        }
        return rows;
    }
    for (const QJsonObject &svc : store.services()) {
        QVariantMap row = service_info(svc);
        const QJsonValue last = store.queue(svc.value(QLatin1String("id")).toString()).value(QLatin1String("last_call"));
        if (last.isObject())
            add_call(row, call_t::from_recent_call(last.toObject()));
        else
            add_call(row, call_t{});
        rows.append(row);
    }
    return rows;
}

QVariantList rows::queues(const state_store &store)
{
    QVariantList rows;
    for (const QJsonObject &svc : store.services()) {
        QVariantMap row = service_info(svc);
        const QJsonObject q = store.queue(svc.value(QLatin1String("id")).toString());
        row.insert(QStringLiteral("waiting_count"), q.value(QLatin1String("waiting_count")).toInt());
        const QJsonValue est = q.value(QLatin1String("estimated_wait_sec"));
        row.insert(QStringLiteral("estimated_wait_min"), est.isDouble() ? qMax(1, int(est.toDouble() / 60.0 + 0.5)) : -1);
        rows.append(row);
    }
    return rows;
}
