// Announcer: FIFO, one at a time, stale calls, hold and watchdog (spec US2, research R4).
#include <QDir>
#include <QElapsedTimer>
#include <QFile>
#include <QSignalSpy>
#include <QTemporaryDir>
#include <QTest>

#include "announcer.h"

// Plays nothing; the test decides when a sequence ends. Records overlaps.
class FakePlayer : public ClipPlayer
{
    Q_OBJECT
public:
    using ClipPlayer::ClipPlayer;
    void play(const QStringList &files, int) override
    {
        if (playing)
            overlaps++;
        playing = true;
        played << files;
    }
    void stop() override { playing = false; }
    void end()
    {
        QVERIFY(playing);
        playing = false;
        emit finished();
    }
    bool playing = false;
    int overlaps = 0;
    QList<QStringList> played;
};

static Call call(const QString &number, qint64 calledAtMs, bool recall = false)
{
    Call c;
    c.number = number;
    c.counterNumber = 1;
    c.calledAt = QDateTime::fromMSecsSinceEpoch(calledAtMs);
    c.recall = recall;
    return c;
}

class TestAnnouncer : public QObject
{
    Q_OBJECT
    QTemporaryDir tmp;
    VoicePack pack;
    qint64 now = 1'000'000'000'000;

    std::unique_ptr<Announcer> make(FakePlayer &p)
    {
        auto a = std::make_unique<Announcer>(&p, &pack, [this] { return now; });
        VoiceSettings s;
        s.mode = QStringLiteral("chime"); // one clip per call is enough here
        a->setVoiceSettings(s);
        a->setMinHoldMs(0);
        return a;
    }

private slots:
    void initTestCase()
    {
        QFile f(QDir(tmp.path()).filePath(QStringLiteral("chime.wav")));
        QVERIFY(f.open(QIODevice::WriteOnly));
        f.close();
        pack.load(tmp.path());
    }

    void fifoWithoutOverlap()
    {
        FakePlayer p;
        auto a = make(p);
        QSignalSpy started(a.get(), &Announcer::started);
        QSignalSpy finished(a.get(), &Announcer::finished);
        for (const char *n : { "A1", "B2", "A3", "C4", "D5" })
            a->enqueue(call(QLatin1String(n), now));
        QCOMPARE(started.size(), 1);       // only one at a time
        QVERIFY(a->isActive());
        QCOMPARE(a->current().number, QStringLiteral("A1"));
        QCOMPARE(a->pending(), 4);
        for (int i = 0; i < 5; ++i) {
            p.end();
            QTRY_COMPARE(finished.size(), i + 1); // hold timer (0 ms) runs in the event loop
        }
        QStringList order;
        for (const auto &args : started)
            order << args.first().value<Call>().number;
        QCOMPARE(order, (QStringList{ "A1", "B2", "A3", "C4", "D5" }));
        QCOMPARE(p.overlaps, 0);
        QVERIFY(!a->isActive());
    }

    void staleCallsAreNotSpoken()
    {
        FakePlayer p;
        auto a = make(p);
        QSignalSpy started(a.get(), &Announcer::started);
        QSignalSpy skipped(a.get(), &Announcer::skipped);
        a->enqueue(call(QStringLiteral("A1"), now - 121'000));
        a->enqueue(call(QStringLiteral("A2"), now - 119'000));
        QCOMPARE(skipped.size(), 1);
        QCOMPARE(started.size(), 1);
        QCOMPARE(a->current().number, QStringLiteral("A2"));
    }

    void recallOfQueuedTicketPlaysTwice()
    {
        FakePlayer p;
        auto a = make(p);
        QSignalSpy started(a.get(), &Announcer::started);
        a->enqueue(call(QStringLiteral("A1"), now));
        a->enqueue(call(QStringLiteral("B1"), now));
        a->enqueue(call(QStringLiteral("A1"), now, true));
        p.end();
        QTRY_COMPARE(started.size(), 2);
        p.end();
        QTRY_COMPARE(started.size(), 3);
        QVERIFY(started.last().first().value<Call>().recall);
    }

    void minimumHold()
    {
        FakePlayer p;
        auto a = make(p);
        a->setMinHoldMs(300);
        QSignalSpy finished(a.get(), &Announcer::finished);
        QElapsedTimer t;
        t.start();
        a->enqueue(call(QStringLiteral("A1"), now));
        p.end(); // audio done at once
        QCOMPARE(finished.size(), 0);
        QTRY_COMPARE(finished.size(), 1);
        QVERIFY(t.elapsed() >= 280);
    }

    void modeNoneStillHighlights()
    {
        FakePlayer p;
        auto a = make(p);
        VoiceSettings s;
        s.mode = QStringLiteral("none");
        a->setVoiceSettings(s);
        QSignalSpy started(a.get(), &Announcer::started);
        QSignalSpy finished(a.get(), &Announcer::finished);
        a->enqueue(call(QStringLiteral("A1"), now));
        a->enqueue(call(QStringLiteral("A2"), now));
        QCOMPARE(started.size(), 1);
        QVERIFY(p.played.isEmpty());
        QTRY_COMPARE(finished.size(), 2);
    }

    void watchdogUnblocksQueue()
    {
        FakePlayer p;
        auto a = make(p);
        a->setWatchdogMs(100);
        QSignalSpy finished(a.get(), &Announcer::finished);
        a->enqueue(call(QStringLiteral("A1"), now));
        a->enqueue(call(QStringLiteral("A2"), now));
        // The player never ends A1.
        QTRY_COMPARE(finished.size(), 1);
        QCOMPARE(a->current().number, QStringLiteral("A2"));
    }

    void clearEmptiesQueue()
    {
        FakePlayer p;
        auto a = make(p);
        a->enqueue(call(QStringLiteral("A1"), now));
        a->enqueue(call(QStringLiteral("A2"), now));
        a->clear();
        QVERIFY(!a->isActive());
        QCOMPARE(a->pending(), 0);
        QVERIFY(!p.playing);
    }
};

QTEST_GUILESS_MAIN(TestAnnouncer)
#include "tst_announcer.moc"
