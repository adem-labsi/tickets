#include <QTest>

#include "fixtures.h"
#include "texts.h"

class tst_texts : public QObject
{
    Q_OBJECT

private slots:
    void fills_placeholders()
    {
        QCOMPARE(texts::text(live_fixture(), QStringLiteral("kiosk.people_waiting"), QStringLiteral("en"),
                             {{QStringLiteral("count"), QStringLiteral("4")}}),
                 QStringLiteral("4 waiting"));
    }

    void falls_back_to_french_then_to_the_key()
    {
        QCOMPARE(texts::text(live_fixture(), QStringLiteral("ticket.number"), QStringLiteral("ar")), QStringLiteral("Votre numéro"));
        QCOMPARE(texts::text(live_fixture(), QStringLiteral("nope.key"), QStringLiteral("fr")), QStringLiteral("nope.key"));
    }

    void localized_names()
    {
        const QJsonValue name = live_fixture().value(QLatin1String("branch")).toObject().value(QLatin1String("name"));
        QCOMPARE(texts::localized(name, QStringLiteral("ar")), QStringLiteral("الوكالة الرئيسية"));
        QCOMPARE(texts::localized(QJsonObject{{QStringLiteral("fr"), QStringLiteral("Caisse")}}, QStringLiteral("en")),
                 QStringLiteral("Caisse"));
    }
};

QTEST_GUILESS_MAIN(tst_texts)
#include "tst_texts.moc"
