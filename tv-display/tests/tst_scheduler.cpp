// PlaylistScheduler: weights, schedules, cache, playlist switch (spec US3, research R9).
#include <QJsonArray>
#include <QJsonObject>
#include <QSignalSpy>
#include <QTest>

#include "scheduler.h"

static QString sha(int i)
{
    return QString(64, QLatin1Char('0' + i));
}

static QJsonObject item(int i, int weight, const QJsonValue &schedule = QJsonValue::Null)
{
    return { { QStringLiteral("ad"), QJsonObject{ { QStringLiteral("id"), QStringLiteral("ad%1").arg(i) },
                                                  { QStringLiteral("kind"), QStringLiteral("image") },
                                                  { QStringLiteral("mimeType"), QStringLiteral("image/png") },
                                                  { QStringLiteral("sha256"), sha(i) },
                                                  { QStringLiteral("url"), QStringLiteral("/api/v1/ads/ad%1/file").arg(i) },
                                                  { QStringLiteral("durationSec"), QJsonValue::Null } } },
             { QStringLiteral("durationSec"), 10 },
             { QStringLiteral("weight"), weight },
             { QStringLiteral("schedule"), schedule } };
}

static QJsonObject playlist(const QString &id, const QJsonArray &items)
{
    return { { QStringLiteral("id"), id }, { QStringLiteral("name"), id }, { QStringLiteral("items"), items } };
}

static QJsonObject window(const char *from, const char *to, const QJsonArray &days = {})
{
    return { { QStringLiteral("startDate"), QJsonValue::Null }, { QStringLiteral("endDate"), QJsonValue::Null },
             { QStringLiteral("daysOfWeek"), days }, { QStringLiteral("startTime"), QLatin1String(from) },
             { QStringLiteral("endTime"), QLatin1String(to) } };
}

class TestScheduler : public QObject
{
    Q_OBJECT
    // Monday 2026-12-07 10:00 local
    QDateTime now = QDateTime(QDate(2026, 12, 7), QTime(10, 0));
    QSet<QString> cached;

    std::unique_ptr<PlaylistScheduler> make()
    {
        auto s = std::make_unique<PlaylistScheduler>([this] { return now; },
                                                     [this](const QString &h) { return cached.contains(h); },
                                                     [](const QString &h) { return QStringLiteral("/cache/") + h; });
        s->setAutoAdvance(false);
        return s;
    }
    static QString playing(const PlaylistScheduler &s) { return s.current().value(QStringLiteral("adId")).toString(); }

private slots:
    void init()
    {
        now = QDateTime(QDate(2026, 12, 7), QTime(10, 0));
        cached = { sha(1), sha(2), sha(3) };
    }

    void spreadKeepsWeights()
    {
        const QList<int> seq = PlaylistScheduler::spread({ 3, 1 });
        QCOMPARE(seq.count(0), 3);
        QCOMPARE(seq.count(1), 1);
        const QList<int> even = PlaylistScheduler::spread({ 2, 2, 1 });
        for (int i = 1; i < even.size(); ++i)
            QVERIFY2(even[i] != even[i - 1], "repeats must be spread out");
        QVERIFY(PlaylistScheduler::spread({}).isEmpty());
    }

    void weightsOverManyCycles() // SC-005
    {
        auto s = make();
        s->setPlaylist(playlist(QStringLiteral("p"), { item(1, 3), item(2, 1), item(3, 2) }));
        QHash<QString, int> counts;
        for (int i = 0; i < 100 * 6; ++i) {
            counts[playing(*s)]++;
            s->advance();
        }
        QCOMPARE(counts.value(QStringLiteral("ad1")), 300);
        QCOMPARE(counts.value(QStringLiteral("ad2")), 100);
        QCOMPARE(counts.value(QStringLiteral("ad3")), 200);
    }

    void currentHasFileUrl()
    {
        auto s = make();
        s->setPlaylist(playlist(QStringLiteral("p"), { item(1, 1) }));
        QCOMPARE(s->current().value(QStringLiteral("source")).toString(), QStringLiteral("file:///cache/") + sha(1));
        QCOMPARE(s->current().value(QStringLiteral("durationSec")).toInt(), 10);
        const int seq = s->current().value(QStringLiteral("seq")).toInt();
        s->advance();
        QCOMPARE(playing(*s), QStringLiteral("ad1"));
        QVERIFY(s->current().value(QStringLiteral("seq")).toInt() > seq); // restarts even when it is the same ad
    }

    void scheduleWindow()
    {
        auto s = make();
        s->setPlaylist(playlist(QStringLiteral("p"), { item(1, 1, window("08:00", "12:00")), item(2, 1) }));
        QSet<QString> seen;
        for (int i = 0; i < 4; ++i, s->advance())
            seen << playing(*s);
        QCOMPARE(seen, (QSet<QString>{ "ad1", "ad2" }));
        now.setTime(QTime(13, 0));
        s->advance();
        for (int i = 0; i < 4; ++i, s->advance())
            QCOMPARE(playing(*s), QStringLiteral("ad2"));
    }

    void scheduleRules_data()
    {
        QTest::addColumn<QJsonObject>("schedule");
        QTest::addColumn<QDateTime>("at");
        QTest::addColumn<bool>("plays");
        const QDate mon(2026, 12, 7), sun(2026, 12, 6);
        QTest::newRow("inside window") << window("08:00", "12:00") << QDateTime(mon, QTime(11, 59)) << true;
        QTest::newRow("end excluded") << window("08:00", "12:00") << QDateTime(mon, QTime(12, 0)) << false;
        QTest::newRow("sunday only, monday") << window("00:00", "23:59", { 0 }) << QDateTime(mon, QTime(10, 0)) << false;
        QTest::newRow("sunday only, sunday") << window("00:00", "23:59", { 0 }) << QDateTime(sun, QTime(10, 0)) << true;
        QTest::newRow("night 23:00") << window("22:00", "02:00") << QDateTime(mon, QTime(23, 0)) << true;
        QTest::newRow("night 01:00") << window("22:00", "02:00") << QDateTime(mon, QTime(1, 0)) << true;
        QTest::newRow("night 03:00") << window("22:00", "02:00") << QDateTime(mon, QTime(3, 0)) << false;
        // 01:00 on Monday belongs to Sunday's night window.
        QTest::newRow("night, sunday's window") << window("22:00", "02:00", { 0 }) << QDateTime(mon, QTime(1, 0)) << true;
        QJsonObject dates = window("08:00", "18:00");
        dates.insert(QStringLiteral("startDate"), QStringLiteral("2026-12-01"));
        dates.insert(QStringLiteral("endDate"), QStringLiteral("2026-12-06"));
        QTest::newRow("after end date") << dates << QDateTime(mon, QTime(10, 0)) << false;
        QTest::newRow("on end date") << dates << QDateTime(sun, QTime(10, 0)) << true;
        QJsonObject noTimes = window("08:00", "18:00");
        noTimes.insert(QStringLiteral("startTime"), QJsonValue::Null);
        noTimes.insert(QStringLiteral("endTime"), QJsonValue::Null);
        QTest::newRow("whole day") << noTimes << QDateTime(mon, QTime(23, 59)) << true;
    }
    void scheduleRules()
    {
        QFETCH(QJsonObject, schedule);
        QFETCH(QDateTime, at);
        QFETCH(bool, plays);
        bool always = true;
        const AdSchedule s = AdSchedule::fromJson(schedule, &always);
        QVERIFY(!always);
        QCOMPARE(s.matches(at), plays);
    }

    void uncachedItemsSkipped()
    {
        cached = { sha(1) };
        auto s = make();
        s->setPlaylist(playlist(QStringLiteral("p"), { item(1, 1), item(2, 5) }));
        for (int i = 0; i < 6; ++i, s->advance())
            QCOMPARE(playing(*s), QStringLiteral("ad1"));
        cached << sha(2);
        bool sawTwo = false;
        for (int i = 0; i < 12; ++i, s->advance())
            sawTwo |= playing(*s) == QLatin1String("ad2");
        QVERIFY(sawTwo);
    }

    void placeholderUntilCached()
    {
        cached.clear();
        auto s = make();
        s->setPlaylist(playlist(QStringLiteral("p"), { item(1, 1) }));
        QVERIFY(s->current().isEmpty());
        cached << sha(1);
        s->onCacheReady();
        QCOMPARE(playing(*s), QStringLiteral("ad1"));
    }

    void switchAtEndOfCurrentItem()
    {
        auto s = make();
        QSignalSpy switched(s.get(), &PlaylistScheduler::switched);
        s->setPlaylist(playlist(QStringLiteral("p1"), { item(1, 1) }));
        QCOMPARE(switched.size(), 1);
        s->setPlaylist(playlist(QStringLiteral("p2"), { item(2, 1) }));
        QVERIFY(s->hasPending());
        QCOMPARE(playing(*s), QStringLiteral("ad1")); // not interrupted
        s->advance();
        QCOMPARE(switched.size(), 2);
        QCOMPARE(switched.last().first().toString(), QStringLiteral("p2"));
        QCOMPARE(playing(*s), QStringLiteral("ad2"));
    }

    void noPlaylistShowsPlaceholder()
    {
        auto s = make();
        s->setPlaylist(playlist(QStringLiteral("p1"), { item(1, 1) }));
        s->setPlaylist(QJsonValue::Null);
        s->advance();
        QVERIFY(s->current().isEmpty());
    }

    void unsupportedKindSkipped()
    {
        QJsonObject odd = item(1, 1);
        QJsonObject ad = odd.value(QLatin1String("ad")).toObject();
        ad.insert(QStringLiteral("kind"), QStringLiteral("hologram"));
        odd.insert(QStringLiteral("ad"), ad);
        const ParsedPlaylist p = ParsedPlaylist::fromJson(playlist(QStringLiteral("p"), { odd, item(2, 1) }));
        QCOMPARE(p.items.size(), 1);
    }
};

QTEST_GUILESS_MAIN(TestScheduler)
#include "tst_scheduler.moc"
