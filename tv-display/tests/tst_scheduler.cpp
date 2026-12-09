// playlist_scheduler: weights, schedules, cache, playlist switch (spec US3, research R9).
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
                                                  { QStringLiteral("mime_type"), QStringLiteral("image/png") },
                                                  { QStringLiteral("sha256"), sha(i) },
                                                  { QStringLiteral("url"), QStringLiteral("/ads/ad%1/file").arg(i) },
                                                  { QStringLiteral("duration_sec"), QJsonValue::Null } } },
             { QStringLiteral("duration_sec"), 10 },
             { QStringLiteral("weight"), weight },
             { QStringLiteral("schedule"), schedule } };
}

static QJsonObject playlist(const QString &id, const QJsonArray &items)
{
    return { { QStringLiteral("id"), id }, { QStringLiteral("name"), id }, { QStringLiteral("items"), items } };
}

static QJsonObject window(const char *from, const char *to, const QJsonArray &days = {})
{
    return { { QStringLiteral("start_date"), QJsonValue::Null }, { QStringLiteral("end_date"), QJsonValue::Null },
             { QStringLiteral("days_of_week"), days }, { QStringLiteral("start_time"), QLatin1String(from) },
             { QStringLiteral("end_time"), QLatin1String(to) } };
}

class test_scheduler : public QObject
{
    Q_OBJECT
    // Monday 2026-12-07 10:00 local
    QDateTime now = QDateTime(QDate(2026, 12, 7), QTime(10, 0));
    QSet<QString> cached;

    std::unique_ptr<playlist_scheduler> make()
    {
        auto s = std::make_unique<playlist_scheduler>([this] { return now; },
                                                     [this](const QString &h) { return cached.contains(h); },
                                                     [](const QString &h) { return QStringLiteral("/cache/") + h; });
        s->set_auto_advance(false);
        return s;
    }
    static QString playing(const playlist_scheduler &s) { return s.current().value(QStringLiteral("ad_id")).toString(); }

private slots:
    void init()
    {
        now = QDateTime(QDate(2026, 12, 7), QTime(10, 0));
        cached = { sha(1), sha(2), sha(3) };
    }

    void spread_keeps_weights()
    {
        const QList<int> seq = playlist_scheduler::spread({ 3, 1 });
        QCOMPARE(seq.count(0), 3);
        QCOMPARE(seq.count(1), 1);
        const QList<int> even = playlist_scheduler::spread({ 2, 2, 1 });
        for (int i = 1; i < even.size(); ++i)
            QVERIFY2(even[i] != even[i - 1], "repeats must be spread out");
        QVERIFY(playlist_scheduler::spread({}).isEmpty());
    }

    void weights_over_many_cycles() // SC-005
    {
        auto s = make();
        s->set_playlist(playlist(QStringLiteral("p"), { item(1, 3), item(2, 1), item(3, 2) }));
        QHash<QString, int> counts;
        for (int i = 0; i < 100 * 6; ++i) {
            counts[playing(*s)]++;
            s->advance();
        }
        QCOMPARE(counts.value(QStringLiteral("ad1")), 300);
        QCOMPARE(counts.value(QStringLiteral("ad2")), 100);
        QCOMPARE(counts.value(QStringLiteral("ad3")), 200);
    }

    void current_has_file_url()
    {
        auto s = make();
        s->set_playlist(playlist(QStringLiteral("p"), { item(1, 1) }));
        QCOMPARE(s->current().value(QStringLiteral("source")).toString(), QStringLiteral("file:///cache/") + sha(1));
        QCOMPARE(s->current().value(QStringLiteral("duration_sec")).toInt(), 10);
        const int seq = s->current().value(QStringLiteral("seq")).toInt();
        s->advance();
        QCOMPARE(playing(*s), QStringLiteral("ad1"));
        QVERIFY(s->current().value(QStringLiteral("seq")).toInt() > seq); // restarts even when it is the same ad
    }

    void schedule_window()
    {
        auto s = make();
        s->set_playlist(playlist(QStringLiteral("p"), { item(1, 1, window("08:00", "12:00")), item(2, 1) }));
        QSet<QString> seen;
        for (int i = 0; i < 4; ++i, s->advance())
            seen << playing(*s);
        QCOMPARE(seen, (QSet<QString>{ "ad1", "ad2" }));
        now.setTime(QTime(13, 0));
        s->advance();
        for (int i = 0; i < 4; ++i, s->advance())
            QCOMPARE(playing(*s), QStringLiteral("ad2"));
    }

    void schedule_rules_data()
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
        dates.insert(QStringLiteral("start_date"), QStringLiteral("2026-12-01"));
        dates.insert(QStringLiteral("end_date"), QStringLiteral("2026-12-06"));
        QTest::newRow("after end date") << dates << QDateTime(mon, QTime(10, 0)) << false;
        QTest::newRow("on end date") << dates << QDateTime(sun, QTime(10, 0)) << true;
        QJsonObject no_times = window("08:00", "18:00");
        no_times.insert(QStringLiteral("start_time"), QJsonValue::Null);
        no_times.insert(QStringLiteral("end_time"), QJsonValue::Null);
        QTest::newRow("whole day") << no_times << QDateTime(mon, QTime(23, 59)) << true;
    }
    void schedule_rules()
    {
        QFETCH(QJsonObject, schedule);
        QFETCH(QDateTime, at);
        QFETCH(bool, plays);
        bool always = true;
        const ad_schedule s = ad_schedule::from_json(schedule, &always);
        QVERIFY(!always);
        QCOMPARE(s.matches(at), plays);
    }

    void uncached_items_skipped()
    {
        cached = { sha(1) };
        auto s = make();
        s->set_playlist(playlist(QStringLiteral("p"), { item(1, 1), item(2, 5) }));
        for (int i = 0; i < 6; ++i, s->advance())
            QCOMPARE(playing(*s), QStringLiteral("ad1"));
        cached << sha(2);
        bool saw_two = false;
        for (int i = 0; i < 12; ++i, s->advance())
            saw_two |= playing(*s) == QLatin1String("ad2");
        QVERIFY(saw_two);
    }

    void placeholder_until_cached()
    {
        cached.clear();
        auto s = make();
        s->set_playlist(playlist(QStringLiteral("p"), { item(1, 1) }));
        QVERIFY(s->current().isEmpty());
        cached << sha(1);
        s->on_cache_ready();
        QCOMPARE(playing(*s), QStringLiteral("ad1"));
    }

    void switch_at_end_of_current_item()
    {
        auto s = make();
        QSignalSpy switched(s.get(), &playlist_scheduler::switched);
        s->set_playlist(playlist(QStringLiteral("p1"), { item(1, 1) }));
        QCOMPARE(switched.size(), 1);
        s->set_playlist(playlist(QStringLiteral("p2"), { item(2, 1) }));
        QVERIFY(s->has_pending());
        QCOMPARE(playing(*s), QStringLiteral("ad1")); // not interrupted
        s->advance();
        QCOMPARE(switched.size(), 2);
        QCOMPARE(switched.last().first().toString(), QStringLiteral("p2"));
        QCOMPARE(playing(*s), QStringLiteral("ad2"));
    }

    void no_playlist_shows_placeholder()
    {
        auto s = make();
        s->set_playlist(playlist(QStringLiteral("p1"), { item(1, 1) }));
        s->set_playlist(QJsonValue::Null);
        s->advance();
        QVERIFY(s->current().isEmpty());
    }

    void unsupported_kind_skipped()
    {
        QJsonObject odd = item(1, 1);
        QJsonObject ad = odd.value(QLatin1String("ad")).toObject();
        ad.insert(QStringLiteral("kind"), QStringLiteral("hologram"));
        odd.insert(QStringLiteral("ad"), ad);
        const parsed_playlist p = parsed_playlist::from_json(playlist(QStringLiteral("p"), { odd, item(2, 1) }));
        QCOMPARE(p.items.size(), 1);
    }
};

QTEST_GUILESS_MAIN(test_scheduler)
#include "tst_scheduler.moc"
