#include <QTest>

#include "serverclock.h"

class TestServerClock : public QObject
{
    Q_OBJECT
    qint64 local = 1'000'000'000'000;
    const QDateTime base = QDateTime::fromMSecsSinceEpoch(1'000'000'000'000);

private slots:
    void init() { local = 1'000'000'000'000; }

    void snapshotSetsOffset()
    {
        ServerClock c;
        c.setLocalNow([this] { return local; });
        QVERIFY(!c.synced());
        c.syncFromSnapshot(base.addSecs(2 * 3600)); // local clock 2 h behind
        QVERIFY(c.synced());
        QCOMPARE(c.offsetMs(), qint64(2 * 3600 * 1000));
        local += 5000;
        QCOMPARE(c.nowMs(), base.addSecs(2 * 3600 + 5).toMSecsSinceEpoch());
    }

    void pongUsesHalfRoundTrip()
    {
        ServerClock c;
        c.setLocalNow([this] { return local; });
        const qint64 sent = local;
        const qint64 received = local + 200;
        // The server answered in the middle of the round trip.
        c.syncFromPong(QDateTime::fromMSecsSinceEpoch(sent + 100 + 60000), sent, received);
        QCOMPARE(c.offsetMs(), qint64(60000));
    }

    void slowPongIgnored()
    {
        ServerClock c;
        c.setLocalNow([this] { return local; });
        c.syncFromSnapshot(base.addSecs(10));
        c.syncFromPong(base.addSecs(500), local, local + 1500);
        QCOMPARE(c.offsetMs(), qint64(10000));
    }

    void invalidTimeIgnored()
    {
        ServerClock c;
        c.syncFromSnapshot(QDateTime());
        QVERIFY(!c.synced());
    }
};

QTEST_GUILESS_MAIN(TestServerClock)
#include "tst_serverclock.moc"
