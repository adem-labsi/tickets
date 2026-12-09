// Announcer: FIFO, one at a time, stale calls, hold and watchdog (spec US2, research R4).
#include <QDir>
#include <QElapsedTimer>
#include <QFile>
#include <QSignalSpy>
#include <QTemporaryDir>
#include <QTest>

#include "announcer.h"

// Plays nothing; the test decides when a sequence ends. Records overlaps.
class fake_player : public clip_player
{
    Q_OBJECT
public:
    using clip_player::clip_player;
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

static call_t call(const QString &number, qint64 called_at_ms, bool recall = false)
{
    call_t c;
    c.number = number;
    c.counter_number = 1;
    c.called_at = QDateTime::fromMSecsSinceEpoch(called_at_ms);
    c.recall = recall;
    return c;
}

class test_announcer : public QObject
{
    Q_OBJECT
    QTemporaryDir tmp;
    voice_pack_t pack;
    qint64 now = 1'000'000'000'000;

    std::unique_ptr<announcer> make(fake_player &p)
    {
        auto a = std::make_unique<announcer>(&p, &pack, [this] { return now; });
        voice_settings s;
        s.mode = QStringLiteral("chime"); // one clip per call is enough here
        a->set_voice_settings(s);
        a->set_min_hold_ms(0);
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

    void fifo_without_overlap()
    {
        fake_player p;
        auto a = make(p);
        QSignalSpy started(a.get(), &announcer::started);
        QSignalSpy finished(a.get(), &announcer::finished);
        for (const char *n : { "A1", "B2", "A3", "C4", "D5" })
            a->enqueue(call(QLatin1String(n), now));
        QCOMPARE(started.size(), 1);       // only one at a time
        QVERIFY(a->is_active());
        QCOMPARE(a->current().number, QStringLiteral("A1"));
        QCOMPARE(a->pending(), 4);
        for (int i = 0; i < 5; ++i) {
            p.end();
            QTRY_COMPARE(finished.size(), i + 1); // hold timer (0 ms) runs in the event loop
        }
        QStringList order;
        for (const auto &args : started)
            order << args.first().value<call_t>().number;
        QCOMPARE(order, (QStringList{ "A1", "B2", "A3", "C4", "D5" }));
        QCOMPARE(p.overlaps, 0);
        QVERIFY(!a->is_active());
    }

    void stale_calls_are_not_spoken()
    {
        fake_player p;
        auto a = make(p);
        QSignalSpy started(a.get(), &announcer::started);
        QSignalSpy skipped(a.get(), &announcer::skipped);
        a->enqueue(call(QStringLiteral("A1"), now - 121'000));
        a->enqueue(call(QStringLiteral("A2"), now - 119'000));
        QCOMPARE(skipped.size(), 1);
        QCOMPARE(started.size(), 1);
        QCOMPARE(a->current().number, QStringLiteral("A2"));
    }

    void recall_of_queued_ticket_plays_twice()
    {
        fake_player p;
        auto a = make(p);
        QSignalSpy started(a.get(), &announcer::started);
        a->enqueue(call(QStringLiteral("A1"), now));
        a->enqueue(call(QStringLiteral("B1"), now));
        a->enqueue(call(QStringLiteral("A1"), now, true));
        p.end();
        QTRY_COMPARE(started.size(), 2);
        p.end();
        QTRY_COMPARE(started.size(), 3);
        QVERIFY(started.last().first().value<call_t>().recall);
    }

    void minimum_hold()
    {
        fake_player p;
        auto a = make(p);
        a->set_min_hold_ms(300);
        QSignalSpy finished(a.get(), &announcer::finished);
        QElapsedTimer t;
        t.start();
        a->enqueue(call(QStringLiteral("A1"), now));
        p.end(); // audio done at once
        QCOMPARE(finished.size(), 0);
        QTRY_COMPARE(finished.size(), 1);
        QVERIFY(t.elapsed() >= 280);
    }

    void mode_none_still_highlights()
    {
        fake_player p;
        auto a = make(p);
        voice_settings s;
        s.mode = QStringLiteral("none");
        a->set_voice_settings(s);
        QSignalSpy started(a.get(), &announcer::started);
        QSignalSpy finished(a.get(), &announcer::finished);
        a->enqueue(call(QStringLiteral("A1"), now));
        a->enqueue(call(QStringLiteral("A2"), now));
        QCOMPARE(started.size(), 1);
        QVERIFY(p.played.isEmpty());
        QTRY_COMPARE(finished.size(), 2);
    }

    void watchdog_unblocks_queue()
    {
        fake_player p;
        auto a = make(p);
        a->set_watchdog_ms(100);
        QSignalSpy finished(a.get(), &announcer::finished);
        a->enqueue(call(QStringLiteral("A1"), now));
        a->enqueue(call(QStringLiteral("A2"), now));
        // The player never ends A1.
        QTRY_COMPARE(finished.size(), 1);
        QCOMPARE(a->current().number, QStringLiteral("A2"));
    }

    void clear_empties_queue()
    {
        fake_player p;
        auto a = make(p);
        a->enqueue(call(QStringLiteral("A1"), now));
        a->enqueue(call(QStringLiteral("A2"), now));
        a->clear();
        QVERIFY(!a->is_active());
        QCOMPARE(a->pending(), 0);
        QVERIFY(!p.playing);
    }
};

QTEST_GUILESS_MAIN(test_announcer)
#include "tst_announcer.moc"
