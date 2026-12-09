#pragma once
// One call shown/announced on the TV (data-model.md: Call).
#include <QDateTime>
#include <QJsonObject>
#include <QString>
#include <QVariantMap>

struct Call
{
    QString ticketId;
    QString number;      // as printed, e.g. "A045"
    QString serviceId;
    QString counterId;
    int counterNumber = 0;
    QDateTime calledAt;  // server time
    bool recall = false;

    bool isValid() const { return !number.isEmpty(); }

    // From a RecentCall (GET /live recentCalls, queue.lastCall)
    static Call fromRecentCall(const QJsonObject &o)
    {
        Call c;
        c.ticketId = o.value(QLatin1String("ticketId")).toString();
        c.number = o.value(QLatin1String("number")).toString();
        c.serviceId = o.value(QLatin1String("serviceId")).toString();
        c.counterId = o.value(QLatin1String("counterId")).toString();
        c.counterNumber = o.value(QLatin1String("counterNumber")).toInt();
        c.calledAt = QDateTime::fromString(o.value(QLatin1String("calledAt")).toString(), Qt::ISODateWithMs);
        c.recall = o.value(QLatin1String("recall")).toBool();
        return c;
    }

    // From the data of ticket.called / ticket.recalled
    static Call fromEvent(const QJsonObject &data, bool recall)
    {
        const QJsonObject t = data.value(QLatin1String("ticket")).toObject();
        const QJsonObject ctr = data.value(QLatin1String("counter")).toObject();
        Call c;
        c.ticketId = t.value(QLatin1String("id")).toString();
        c.number = t.value(QLatin1String("number")).toString();
        c.serviceId = t.value(QLatin1String("serviceId")).toString();
        c.counterId = ctr.value(QLatin1String("id")).toString();
        c.counterNumber = ctr.value(QLatin1String("number")).toInt();
        c.calledAt = QDateTime::fromString(t.value(QLatin1String("calledAt")).toString(), Qt::ISODateWithMs);
        c.recall = recall;
        return c;
    }

    QJsonObject toRecentCall() const
    {
        return { { QStringLiteral("ticketId"), ticketId },
                 { QStringLiteral("number"), number },
                 { QStringLiteral("serviceId"), serviceId },
                 { QStringLiteral("counterId"), counterId },
                 { QStringLiteral("counterNumber"), counterNumber },
                 { QStringLiteral("calledAt"), calledAt.toUTC().toString(Qt::ISODateWithMs) },
                 { QStringLiteral("recall"), recall } };
    }

    QVariantMap toVariant() const { return toRecentCall().toVariantMap(); }
};
