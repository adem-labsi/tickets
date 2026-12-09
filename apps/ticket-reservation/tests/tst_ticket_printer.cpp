#include <QImage>
#include <QJsonArray>
#include <QTemporaryFile>
#include <QTest>

#include "fixtures.h"
#include "ticket_printer.h"

class tst_ticket_printer : public QObject
{
    Q_OBJECT

private slots:
    void starts_with_init_and_ends_with_cut()
    {
        const QByteArray b = ticket_printer::build(live_fixture(), ticket_fixture());
        QVERIFY(b.startsWith(QByteArray("\x1b\x40\x1b\x74\x10", 5)));
        QVERIFY(b.endsWith(QByteArray("\x1d\x56\x42\x03", 4)));
    }

    void prints_the_blocks_in_both_ticket_languages()
    {
        const QByteArray b = ticket_printer::build(live_fixture(), ticket_fixture());
        QVERIFY(b.contains("Banque Test / Test Bank"));
        QVERIFY(b.contains("Agence principale / Main branch"));
        QVERIFY(b.contains("A007"));
        QVERIFY(b.contains("Caisse")); // the service has no English name: French
        QVERIFY(b.contains("Personnes avant vous : 4")); // position 5 = 4 ahead
        QVERIFY(b.contains("Attente estim\xe9" "e : 21 min")); // 1250 s, Latin-1
        QVERIFY(b.contains("Merci de votre patience / Thank you for waiting"));
    }

    void never_prints_arabic()
    {
        QJsonObject live = live_fixture();
        QJsonObject settings = live.value(QLatin1String("settings")).toObject();
        settings.insert(QStringLiteral("ticket.languages"), QJsonArray{QStringLiteral("ar"), QStringLiteral("fr")});
        live.insert(QStringLiteral("settings"), settings);
        const QByteArray b = ticket_printer::build(live, ticket_fixture());
        QVERIFY(!b.contains("?\?")); // Arabic would print as '?'
        QVERIFY(b.contains("Agence principale"));
        QVERIFY(!b.contains("Main branch"));
    }

    void follows_ticket_fields_order_and_choice()
    {
        QJsonObject live = live_fixture();
        QJsonObject settings = live.value(QLatin1String("settings")).toObject();
        settings.insert(QStringLiteral("ticket.fields"), QJsonArray{QStringLiteral("service"), QStringLiteral("number")});
        live.insert(QStringLiteral("settings"), settings);
        const QByteArray b = ticket_printer::build(live, ticket_fixture());
        QVERIFY(b.indexOf("Caisse") < b.indexOf("A007"));
        QVERIFY(!b.contains("Bienvenue"));
        QVERIFY(!b.contains(QByteArray("\x1d\x28\x6b", 3))); // no QR
    }

    void qr_content_is_filled()
    {
        QCOMPARE(ticket_printer::qr_text(live_fixture(), ticket_fixture()), QStringLiteral("main-A-A007-42"));
        const QByteArray b = ticket_printer::build(live_fixture(), ticket_fixture());
        QVERIFY(b.contains(QByteArray("\x31\x50\x30", 3) + "main-A-A007-42"));
    }

    void logo_is_a_raster_no_wider_than_the_paper()
    {
        QImage logo(1000, 10, QImage::Format_ARGB32);
        logo.fill(Qt::black);
        QJsonObject live = live_fixture();
        QJsonObject settings = live.value(QLatin1String("settings")).toObject();
        settings.insert(QStringLiteral("ticket.fields"), QJsonArray{QStringLiteral("logo")});
        settings.insert(QStringLiteral("ticket.paper_width_mm"), QStringLiteral("58"));
        live.insert(QStringLiteral("settings"), settings);
        const QByteArray b = ticket_printer::build(live, ticket_fixture(), logo);
        const qsizetype at = b.indexOf(QByteArray("\x1d\x76\x30\x00", 4));
        QVERIFY(at > 0);
        const int row_bytes = uchar(b[at + 4]) | (uchar(b[at + 5]) << 8);
        QVERIFY(row_bytes * 8 <= 384);
    }

    void wraps_long_lines()
    {
        const QStringList lines = ticket_printer::wrap(QStringLiteral("un deux trois quatre cinq six"), 10);
        for (const QString &l : lines)
            QVERIFY(l.size() <= 10);
        QCOMPARE(lines.join(QLatin1Char(' ')), QStringLiteral("un deux trois quatre cinq six"));
    }

    void sends_to_a_file_and_fails_on_a_bad_device()
    {
        QTemporaryFile f;
        QVERIFY(f.open());
        QVERIFY(ticket_printer::send(f.fileName(), "abc"));
        QCOMPARE(f.readAll(), QByteArray("abc"));
        QVERIFY(!ticket_printer::send(QStringLiteral("/nonexistent/dir/lp0"), "abc"));
        QVERIFY(!ticket_printer::send(QString(), "abc"));
    }
};

QTEST_GUILESS_MAIN(tst_ticket_printer)
#include "tst_ticket_printer.moc"
