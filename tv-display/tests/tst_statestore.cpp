// state_store: GET /live answers (spec US1, US4, US5; data-model.md DisplayState;
// contracts/README.md §2). Fixtures were captured from contracts/mock-server.
#include <QFile>
#include <QJsonDocument>
#include <QSignalSpy>
#include <QTest>

#include "models.h"
#include "statestore.h"

static QJsonObject fixture(const char *name)
{
    QFile f(QStringLiteral(BQTV_FIXTURES "/") + QLatin1String(name));
    if (!f.open(QIODevice::ReadOnly))
        qFatal("missing fixture %s", name);
    return QJsonDocument::fromJson(f.readAll()).object();
}

// A RecentCall of ticket A<n> at counter 1, called n seconds after 09:00.
static QJsonObject call(int n, bool recall = false, int seconds_later = 0)
{
    const QString num = QStringLiteral("A%1").arg(n, 3, 10, QLatin1Char('0'));
    return { { QStringLiteral("ticket_id"), QStringLiteral("tk_%1").arg(n) },
             { QStringLiteral("number"), num },
             { QStringLiteral("service_id"), QStringLiteral("svc_cash") },
             { QStringLiteral("counter_id"), QStringLiteral("ctr_c1") },
             { QStringLiteral("counter_number"), 1 },
             { QStringLiteral("called_at"), QStringLiteral("2026-12-08T09:%1:%2.000Z")
                                               .arg((n + seconds_later) / 60, 2, 10, QLatin1Char('0'))
                                               .arg((n + seconds_later) % 60, 2, 10, QLatin1Char('0')) },
             { QStringLiteral("recall"), recall } };
}

// live.json with these recent calls (newest first, as the server gives them).
static QJsonObject with_calls(const QList<QJsonObject> &newest_first, const char *base = "live.json")
{
    QJsonObject l = fixture(base);
    QJsonArray calls;
    for (const QJsonObject &c : newest_first)
        calls.append(c);
    l.insert(QStringLiteral("recent_calls"), calls);
    return l;
}

static QStringList numbers(const QSignalSpy &called)
{
    QStringList out;
    for (const QList<QVariant> &args : called)
        out.append(args.first().value<call_t>().number + (args.first().value<call_t>().recall ? QStringLiteral("*") : QString()));
    return out;
}

class test_state_store : public QObject
{
    Q_OBJECT

private slots:
    void first_read_loads_and_announces_nothing()
    {
        state_store s;
        QSignalSpy applied(&s, &state_store::live_applied);
        QSignalSpy called(&s, &state_store::called);
        s.apply_live(with_calls({ call(2), call(1) }), false);
        QVERIFY(s.has_state());
        QCOMPARE(s.services().size(), 4);
        QCOMPARE(s.display_id(), QStringLiteral("dsp_hall"));
        QVERIFY(s.playlist().isObject());
        QCOMPARE(s.recent_calls().size(), 2);
        QCOMPARE(applied.size(), 1);
        QCOMPARE(called.size(), 0); // what was already called before we connected is not news
    }

    void defaults_fill_missing_settings()
    {
        state_store s;
        QJsonObject l = fixture("live.json");
        QJsonObject settings = l.value(QLatin1String("settings")).toObject();
        settings.remove(QStringLiteral("display.call_highlight_sec"));
        l.insert(QStringLiteral("settings"), settings);
        s.apply_live(l, false);
        QCOMPARE(s.setting(QStringLiteral("display.call_highlight_sec")).toInt(), 8); // from settings.json
    }

    void new_calls_announced_oldest_first_once()
    {
        state_store s;
        s.apply_live(with_calls({ call(1) }), false);
        QSignalSpy called(&s, &state_store::called);
        s.apply_live(with_calls({ call(3), call(2), call(1) }));
        QCOMPARE(numbers(called), QStringList({ QStringLiteral("A002"), QStringLiteral("A003") }));
        s.apply_live(with_calls({ call(3), call(2), call(1) })); // read again: nothing new
        QCOMPARE(called.size(), 2);
        // A recall of A002 is a new entry (same ticket, later time).
        s.apply_live(with_calls({ call(2, true, 30), call(3), call(2), call(1) }));
        QCOMPARE(numbers(called).last(), QStringLiteral("A002*"));
        const call_t c = called.last().first().value<call_t>();
        QCOMPARE(c.counter_number, 1);
        QVERIFY(c.called_at.isValid());
        QVERIFY(s.recent_calls().first().recall); // newest first
    }

    void recent_calls_capped()
    {
        state_store s;
        QList<QJsonObject> many;
        for (int i = 30; i > 0; --i)
            many.append(call(i));
        s.apply_live(with_calls(many), false);
        QCOMPARE(s.recent_calls().size(), state_store::max_recent_calls);
    }

    void queue_last_call_shown()
    {
        state_store s;
        QJsonObject l = with_calls({ call(1) });
        QJsonArray queues = l.value(QLatin1String("queues")).toArray();
        QJsonObject cash = queues.at(0).toObject();
        cash.insert(QStringLiteral("last_call"), call(1));
        queues.replace(0, cash);
        l.insert(QStringLiteral("queues"), queues);
        QSignalSpy changed(&s, &state_store::queuesChanged);
        s.apply_live(l, false);
        QCOMPARE(changed.size(), 1);
        QCOMPARE(s.queue(QStringLiteral("svc_cash")).value(QLatin1String("last_call")).toObject().value(QLatin1String("number")).toString(),
                 QStringLiteral("A001"));
        QCOMPARE(rows::calls(s).size(), 4); // one row per active service
        QCOMPARE(rows::calls(s).first().toMap().value(QStringLiteral("number")).toString(), QStringLiteral("A001"));
    }

    void day_closed_when_calls_are_gone()
    {
        state_store s;
        s.apply_live(with_calls({ call(1) }), false);
        QSignalSpy closed(&s, &state_store::day_closed);
        s.apply_live(with_calls({}));
        QCOMPARE(closed.size(), 1);
        QVERIFY(s.recent_calls().isEmpty());
        s.apply_live(with_calls({})); // still empty: not a new close
        QCOMPARE(closed.size(), 1);
    }

    void commands_run_as_they_come()
    {
        state_store s;
        QSignalSpy cmd(&s, &state_store::display_command);
        QJsonObject l = fixture("live.json");
        l.insert(QStringLiteral("commands"),
                 QJsonArray{ QJsonObject{ { QStringLiteral("id"), QStringLiteral("cmd_1") },
                                          { QStringLiteral("command"), QStringLiteral("identify") },
                                          { QStringLiteral("args"), QJsonObject{} },
                                          { QStringLiteral("issued_at"), QStringLiteral("2026-12-08T09:00:00.000Z") } } });
        s.apply_live(l, false); // also on the first read: the server keeps them until we read
        QCOMPARE(cmd.size(), 1);
        QCOMPARE(cmd.first().first().toString(), QStringLiteral("identify"));
        s.apply_live(fixture("live.json")); // the server gives each command once
        QCOMPARE(cmd.size(), 1);
    }

    void playlist_changed_only_when_it_changes()
    {
        state_store s;
        s.apply_live(fixture("live.json"), false);
        QSignalSpy pl(&s, &state_store::playlistChanged);
        s.apply_live(fixture("live.json"));
        QCOMPARE(pl.size(), 0);
        QJsonObject none = fixture("live.json");
        none.insert(QStringLiteral("playlist"), QJsonValue::Null);
        s.apply_live(none);
        QCOMPARE(pl.size(), 1);
        QVERIFY(s.playlist().isNull());
        s.apply_live(fixture("live.json"));
        QVERIFY(s.playlist().isObject());
    }

    void settings_keep_this_displays_overrides()
    {
        state_store s;
        QSignalSpy changed(&s, &state_store::settingsChanged);
        s.apply_live(fixture("live-override.json"), false); // this display: layout adsTop
        QCOMPARE(s.setting(QStringLiteral("display.layout")).toString(), QStringLiteral("adsTop"));
        QCOMPARE(changed.size(), 1);
        s.apply_live(fixture("live-override.json"));
        QCOMPARE(changed.size(), 1); // same settings: no change signal
        QJsonObject l = fixture("live-override.json");
        QJsonObject settings = l.value(QLatin1String("settings")).toObject();
        settings.insert(QStringLiteral("display.ticker_text"), QJsonObject{ { QStringLiteral("fr"), QStringLiteral("Bienvenue") } });
        l.insert(QStringLiteral("settings"), settings);
        s.apply_live(l);
        QCOMPARE(changed.size(), 2);
        QCOMPARE(s.setting(QStringLiteral("display.layout")).toString(), QStringLiteral("adsTop"));
        QCOMPARE(s.setting(QStringLiteral("display.ticker_text")).toMap().value(QStringLiteral("fr")).toString(), QStringLiteral("Bienvenue"));
    }

    void global_recent_calls()
    {
        state_store s;
        QJsonObject l = with_calls({ call(5), call(4), call(3), call(2), call(1) });
        QJsonObject settings = l.value(QLatin1String("settings")).toObject();
        settings.insert(QStringLiteral("display.recent_calls_mode"), QStringLiteral("global"));
        settings.insert(QStringLiteral("display.recent_calls_count"), 3);
        l.insert(QStringLiteral("settings"), settings);
        s.apply_live(l, false);
        QCOMPARE(rows::calls(s).size(), 3); // last N
        QCOMPARE(rows::queues(s).size(), 4);
    }

    void persistence_round_trip()
    {
        state_store a;
        a.apply_live(with_calls({ call(1) }), false);
        const QJsonObject saved = a.to_json();

        state_store b;
        QSignalSpy called(&b, &state_store::called);
        QSignalSpy applied(&b, &state_store::live_applied);
        QVERIFY(b.from_json(saved));
        QVERIFY(b.has_state());
        QCOMPARE(b.recent_calls().size(), 1);
        QCOMPARE(b.recent_calls().first().number, QStringLiteral("A001"));
        QCOMPARE(b.playlist(), a.playlist());
        QCOMPARE(b.settings(), a.settings());
        QCOMPARE(called.size(), 0);  // nothing is announced again
        QCOMPARE(applied.size(), 0); // and it does not count as being online
        QVERIFY(!b.from_json(QJsonObject{}));
        // The first read after a restart announces nothing either.
        b.apply_live(with_calls({ call(2), call(1) }), false);
        QCOMPARE(called.size(), 0);
    }
};

QTEST_GUILESS_MAIN(test_state_store)
#include "tst_statestore.moc"
