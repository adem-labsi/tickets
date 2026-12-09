#pragma once
// One call shown/announced on the TV (data-model.md: Call).
#include <QDateTime>
#include <QJsonObject>
#include <QString>
#include <QVariantMap>

struct call_t
{
    QString ticket_id;
    QString number;      // as printed, e.g. "A045"
    QString service_id;
    QString counter_id;
    int counter_number = 0;
    QDateTime called_at;  // server time
    bool recall = false;

    bool is_valid() const { return !number.isEmpty(); }

    // From a RecentCall (GET /live recent_calls, queue.last_call)
    static call_t from_recent_call(const QJsonObject &o)
    {
        call_t c;
        c.ticket_id = o.value(QLatin1String("ticket_id")).toString();
        c.number = o.value(QLatin1String("number")).toString();
        c.service_id = o.value(QLatin1String("service_id")).toString();
        c.counter_id = o.value(QLatin1String("counter_id")).toString();
        c.counter_number = o.value(QLatin1String("counter_number")).toInt();
        c.called_at = QDateTime::fromString(o.value(QLatin1String("called_at")).toString(), Qt::ISODateWithMs);
        c.recall = o.value(QLatin1String("recall")).toBool();
        return c;
    }

    // From the data of ticket.called / ticket.recalled
    static call_t from_event(const QJsonObject &data, bool recall)
    {
        const QJsonObject t = data.value(QLatin1String("ticket")).toObject();
        const QJsonObject ctr = data.value(QLatin1String("counter")).toObject();
        call_t c;
        c.ticket_id = t.value(QLatin1String("id")).toString();
        c.number = t.value(QLatin1String("number")).toString();
        c.service_id = t.value(QLatin1String("service_id")).toString();
        c.counter_id = ctr.value(QLatin1String("id")).toString();
        c.counter_number = ctr.value(QLatin1String("number")).toInt();
        c.called_at = QDateTime::fromString(t.value(QLatin1String("called_at")).toString(), Qt::ISODateWithMs);
        c.recall = recall;
        return c;
    }

    QJsonObject to_recent_call() const
    {
        return { { QStringLiteral("ticket_id"), ticket_id },
                 { QStringLiteral("number"), number },
                 { QStringLiteral("service_id"), service_id },
                 { QStringLiteral("counter_id"), counter_id },
                 { QStringLiteral("counter_number"), counter_number },
                 { QStringLiteral("called_at"), called_at.toUTC().toString(Qt::ISODateWithMs) },
                 { QStringLiteral("recall"), recall } };
    }

    QVariantMap to_variant() const { return to_recent_call().toVariantMap(); }
};
