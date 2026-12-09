#include <QTest>

#include "serverclock.h"

class test_server_clock : public QObject
{
    Q_OBJECT
    qint64 local = 1'000'000'000'000;
    const QDateTime base = QDateTime::fromMSecsSinceEpoch(1'000'000'000'000);

private slots:
    void init() { local = 1'000'000'000'000; }

    void server_time_sets_offset()
    {
        server_clock c;
        c.set_local_now([this] { return local; });
        QVERIFY(!c.synced());
        c.sync_from_server_time(base.addSecs(2 * 3600)); // local clock 2 h behind
        QVERIFY(c.synced());
        QCOMPARE(c.offset_ms(), qint64(2 * 3600 * 1000));
        local += 5000;
        QCOMPARE(c.now_ms(), base.addSecs(2 * 3600 + 5).toMSecsSinceEpoch());
    }

    void read_uses_half_round_trip()
    {
        server_clock c;
        c.set_local_now([this] { return local; });
        const qint64 sent = local;
        const qint64 received = local + 200;
        // The server answered in the middle of the round trip.
        c.sync_from_round_trip(QDateTime::fromMSecsSinceEpoch(sent + 100 + 60000), sent, received);
        QCOMPARE(c.offset_ms(), qint64(60000));
    }

    void slow_read_ignored_once_synced()
    {
        server_clock c;
        c.set_local_now([this] { return local; });
        c.sync_from_server_time(base.addSecs(10));
        c.sync_from_round_trip(base.addSecs(500), local, local + 1500);
        QCOMPARE(c.offset_ms(), qint64(10000));
    }

    void slow_first_read_still_sets()
    {
        server_clock c;
        c.set_local_now([this] { return local; });
        c.sync_from_round_trip(base.addSecs(500), local - 1500, local);
        QVERIFY(c.synced());
        QCOMPARE(c.offset_ms(), qint64(500000));
    }

    void invalid_time_ignored()
    {
        server_clock c;
        c.sync_from_server_time(QDateTime());
        QVERIFY(!c.synced());
    }
};

QTEST_GUILESS_MAIN(test_server_clock)
#include "tst_serverclock.moc"
