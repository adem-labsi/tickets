#include "models.h"

#include "statestore.h"

VariantListModel::VariantListModel(const QStringList &roles, QObject *parent)
    : QAbstractListModel(parent), m_roles(roles)
{
}

int VariantListModel::rowCount(const QModelIndex &parent) const
{
    return parent.isValid() ? 0 : int(m_rows.size());
}

QVariant VariantListModel::data(const QModelIndex &index, int role) const
{
    const int r = role - Qt::UserRole;
    if (!index.isValid() || index.row() >= m_rows.size() || r < 0 || r >= m_roles.size())
        return {};
    return m_rows.at(index.row()).toMap().value(m_roles.at(r));
}

QHash<int, QByteArray> VariantListModel::roleNames() const
{
    QHash<int, QByteArray> names;
    for (int i = 0; i < m_roles.size(); ++i)
        names.insert(Qt::UserRole + i, m_roles.at(i).toUtf8());
    return names;
}

void VariantListModel::setRows(const QVariantList &rows)
{
    if (rows == m_rows)
        return;
    const bool countChange = rows.size() != m_rows.size();
    beginResetModel();
    m_rows = rows;
    endResetModel();
    if (countChange)
        emit countChanged();
}

static QVariantMap serviceInfo(const QJsonObject &s)
{
    return { { QStringLiteral("serviceId"), s.value(QLatin1String("id")).toString() },
             { QStringLiteral("letter"), s.value(QLatin1String("code")).toString() },
             { QStringLiteral("serviceName"), s.value(QLatin1String("name")).toObject().toVariantMap() },
             { QStringLiteral("serviceColor"), s.value(QLatin1String("color")).toString() } };
}

static void addCall(QVariantMap &row, const Call &c)
{
    row.insert(QStringLiteral("number"), c.number);
    row.insert(QStringLiteral("counterNumber"), c.counterNumber);
    row.insert(QStringLiteral("recall"), c.recall);
    row.insert(QStringLiteral("ticketId"), c.ticketId);
}

QVariantList Rows::calls(const StateStore &store)
{
    QVariantList rows;
    const QVariantMap s = store.settings();
    if (s.value(QStringLiteral("display.recentCallsMode")).toString() == QLatin1String("global")) {
        const int n = qBound(1, s.value(QStringLiteral("display.recentCallsCount"), 5).toInt(), 10);
        for (const Call &c : store.recentCalls()) {
            if (rows.size() >= n)
                break;
            QVariantMap row = serviceInfo(store.service(c.serviceId));
            row.insert(QStringLiteral("serviceId"), c.serviceId);
            addCall(row, c);
            rows.append(row);
        }
        return rows;
    }
    for (const QJsonObject &svc : store.services()) {
        QVariantMap row = serviceInfo(svc);
        const QJsonValue last = store.queue(svc.value(QLatin1String("id")).toString()).value(QLatin1String("lastCall"));
        if (last.isObject())
            addCall(row, Call::fromRecentCall(last.toObject()));
        else
            addCall(row, Call{});
        rows.append(row);
    }
    return rows;
}

QVariantList Rows::queues(const StateStore &store)
{
    QVariantList rows;
    for (const QJsonObject &svc : store.services()) {
        QVariantMap row = serviceInfo(svc);
        const QJsonObject q = store.queue(svc.value(QLatin1String("id")).toString());
        row.insert(QStringLiteral("waitingCount"), q.value(QLatin1String("waitingCount")).toInt());
        const QJsonValue est = q.value(QLatin1String("estimatedWaitSec"));
        row.insert(QStringLiteral("estimatedWaitMin"), est.isDouble() ? qMax(1, int(est.toDouble() / 60.0 + 0.5)) : -1);
        rows.append(row);
    }
    return rows;
}
