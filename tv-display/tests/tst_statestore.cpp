// StateStore: GET /live answers (spec US1, US4, US5; data-model.md DisplayState;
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
static QJsonObject call(int n, bool recall = false, int secondsLater = 0)
{
    const QString num = QStringLiteral("A%1").arg(n, 3, 10, QLatin1Char('0'));
    return { { QStringLiteral("ticketId"), QStringLiteral("tk_%1").arg(n) },
             { QStringLiteral("number"), num },
             { QStringLiteral("serviceId"), QStringLiteral("svc_cash") },
             { QStringLiteral("counterId"), QStringLiteral("ctr_c1") },
             { QStringLiteral("counterNumber"), 1 },
             { QStringLiteral("calledAt"), QStringLiteral("2026-12-08T09:%1:%2.000Z")
                                               .arg((n + secondsLater) / 60, 2, 10, QLatin1Char('0'))
                                               .arg((n + secondsLater) % 60, 2, 10, QLatin1Char('0')) },
             { QStringLiteral("recall"), recall } };
}

// live.json with these recent calls (newest first, as the server gives them).
static QJsonObject withCalls(const QList<QJsonObject> &newestFirst, const char *base = "live.json")
{
    QJsonObject l = fixture(base);
    QJsonArray calls;
    for (const QJsonObject &c : newestFirst)
        calls.append(c);
    l.insert(QStringLiteral("recentCalls"), calls);
    return l;
}

static QStringList numbers(const QSignalSpy &called)
{
    QStringList out;
    for (const QList<QVariant> &args : called)
        out.append(args.first().value<Call>().number + (args.first().value<Call>().recall ? QStringLiteral("*") : QString()));
    return out;
}

class TestStateStore : public QObject
{
    Q_OBJECT

private slots:
    void firstReadLoadsAndAnnouncesNothing()
    {
        StateStore s;
        QSignalSpy applied(&s, &StateStore::liveApplied);
        QSignalSpy called(&s, &StateStore::called);
        s.applyLive(withCalls({ call(2), call(1) }), false);
        QVERIFY(s.hasState());
        QCOMPARE(s.services().size(), 4);
        QCOMPARE(s.displayId(), QStringLiteral("dsp_hall"));
        QVERIFY(s.playlist().isObject());
        QCOMPARE(s.recentCalls().size(), 2);
        QCOMPARE(applied.size(), 1);
        QCOMPARE(called.size(), 0); // what was already called before we connected is not news
    }

    void defaultsFillMissingSettings()
    {
        StateStore s;
        QJsonObject l = fixture("live.json");
        QJsonObject settings = l.value(QLatin1String("settings")).toObject();
        settings.remove(QStringLiteral("display.callHighlightSec"));
        l.insert(QStringLiteral("settings"), settings);
        s.applyLive(l, false);
        QCOMPARE(s.setting(QStringLiteral("display.callHighlightSec")).toInt(), 8); // from settings.json
    }

    void newCallsAnnouncedOldestFirstOnce()
    {
        StateStore s;
        s.applyLive(withCalls({ call(1) }), false);
        QSignalSpy called(&s, &StateStore::called);
        s.applyLive(withCalls({ call(3), call(2), call(1) }));
        QCOMPARE(numbers(called), QStringList({ QStringLiteral("A002"), QStringLiteral("A003") }));
        s.applyLive(withCalls({ call(3), call(2), call(1) })); // read again: nothing new
        QCOMPARE(called.size(), 2);
        // A recall of A002 is a new entry (same ticket, later time).
        s.applyLive(withCalls({ call(2, true, 30), call(3), call(2), call(1) }));
        QCOMPARE(numbers(called).last(), QStringLiteral("A002*"));
        const Call c = called.last().first().value<Call>();
        QCOMPARE(c.counterNumber, 1);
        QVERIFY(c.calledAt.isValid());
        QVERIFY(s.recentCalls().first().recall); // newest first
    }

    void recentCallsCapped()
    {
        StateStore s;
        QList<QJsonObject> many;
        for (int i = 30; i > 0; --i)
            many.append(call(i));
        s.applyLive(withCalls(many), false);
        QCOMPARE(s.recentCalls().size(), StateStore::MaxRecentCalls);
    }

    void queueLastCallShown()
    {
        StateStore s;
        QJsonObject l = withCalls({ call(1) });
        QJsonArray queues = l.value(QLatin1String("queues")).toArray();
        QJsonObject cash = queues.at(0).toObject();
        cash.insert(QStringLiteral("lastCall"), call(1));
        queues.replace(0, cash);
        l.insert(QStringLiteral("queues"), queues);
        QSignalSpy changed(&s, &StateStore::queuesChanged);
        s.applyLive(l, false);
        QCOMPARE(changed.size(), 1);
        QCOMPARE(s.queue(QStringLiteral("svc_cash")).value(QLatin1String("lastCall")).toObject().value(QLatin1String("number")).toString(),
                 QStringLiteral("A001"));
        QCOMPARE(Rows::calls(s).size(), 4); // one row per active service
        QCOMPARE(Rows::calls(s).first().toMap().value(QStringLiteral("number")).toString(), QStringLiteral("A001"));
    }

    void dayClosedWhenCallsAreGone()
    {
        StateStore s;
        s.applyLive(withCalls({ call(1) }), false);
        QSignalSpy closed(&s, &StateStore::dayClosed);
        s.applyLive(withCalls({}));
        QCOMPARE(closed.size(), 1);
        QVERIFY(s.recentCalls().isEmpty());
        s.applyLive(withCalls({})); // still empty: not a new close
        QCOMPARE(closed.size(), 1);
    }

    void commandsRunAsTheyCome()
    {
        StateStore s;
        QSignalSpy cmd(&s, &StateStore::displayCommand);
        QJsonObject l = fixture("live.json");
        l.insert(QStringLiteral("commands"),
                 QJsonArray{ QJsonObject{ { QStringLiteral("id"), QStringLiteral("cmd_1") },
                                          { QStringLiteral("command"), QStringLiteral("identify") },
                                          { QStringLiteral("args"), QJsonObject{} },
                                          { QStringLiteral("issuedAt"), QStringLiteral("2026-12-08T09:00:00.000Z") } } });
        s.applyLive(l, false); // also on the first read: the server keeps them until we read
        QCOMPARE(cmd.size(), 1);
        QCOMPARE(cmd.first().first().toString(), QStringLiteral("identify"));
        s.applyLive(fixture("live.json")); // the server gives each command once
        QCOMPARE(cmd.size(), 1);
    }

    void playlistChangedOnlyWhenItChanges()
    {
        StateStore s;
        s.applyLive(fixture("live.json"), false);
        QSignalSpy pl(&s, &StateStore::playlistChanged);
        s.applyLive(fixture("live.json"));
        QCOMPARE(pl.size(), 0);
        QJsonObject none = fixture("live.json");
        none.insert(QStringLiteral("playlist"), QJsonValue::Null);
        s.applyLive(none);
        QCOMPARE(pl.size(), 1);
        QVERIFY(s.playlist().isNull());
        s.applyLive(fixture("live.json"));
        QVERIFY(s.playlist().isObject());
    }

    void settingsKeepThisDisplaysOverrides()
    {
        StateStore s;
        QSignalSpy changed(&s, &StateStore::settingsChanged);
        s.applyLive(fixture("live-override.json"), false); // this display: layout adsTop
        QCOMPARE(s.setting(QStringLiteral("display.layout")).toString(), QStringLiteral("adsTop"));
        QCOMPARE(changed.size(), 1);
        s.applyLive(fixture("live-override.json"));
        QCOMPARE(changed.size(), 1); // same settings: no change signal
        QJsonObject l = fixture("live-override.json");
        QJsonObject settings = l.value(QLatin1String("settings")).toObject();
        settings.insert(QStringLiteral("display.tickerText"), QJsonObject{ { QStringLiteral("fr"), QStringLiteral("Bienvenue") } });
        l.insert(QStringLiteral("settings"), settings);
        s.applyLive(l);
        QCOMPARE(changed.size(), 2);
        QCOMPARE(s.setting(QStringLiteral("display.layout")).toString(), QStringLiteral("adsTop"));
        QCOMPARE(s.setting(QStringLiteral("display.tickerText")).toMap().value(QStringLiteral("fr")).toString(), QStringLiteral("Bienvenue"));
    }

    void globalRecentCalls()
    {
        StateStore s;
        QJsonObject l = withCalls({ call(5), call(4), call(3), call(2), call(1) });
        QJsonObject settings = l.value(QLatin1String("settings")).toObject();
        settings.insert(QStringLiteral("display.recentCallsMode"), QStringLiteral("global"));
        settings.insert(QStringLiteral("display.recentCallsCount"), 3);
        l.insert(QStringLiteral("settings"), settings);
        s.applyLive(l, false);
        QCOMPARE(Rows::calls(s).size(), 3); // last N
        QCOMPARE(Rows::queues(s).size(), 4);
    }

    void persistenceRoundTrip()
    {
        StateStore a;
        a.applyLive(withCalls({ call(1) }), false);
        const QJsonObject saved = a.toJson();

        StateStore b;
        QSignalSpy called(&b, &StateStore::called);
        QSignalSpy applied(&b, &StateStore::liveApplied);
        QVERIFY(b.fromJson(saved));
        QVERIFY(b.hasState());
        QCOMPARE(b.recentCalls().size(), 1);
        QCOMPARE(b.recentCalls().first().number, QStringLiteral("A001"));
        QCOMPARE(b.playlist(), a.playlist());
        QCOMPARE(b.settings(), a.settings());
        QCOMPARE(called.size(), 0);  // nothing is announced again
        QCOMPARE(applied.size(), 0); // and it does not count as being online
        QVERIFY(!b.fromJson(QJsonObject{}));
        // The first read after a restart announces nothing either.
        b.applyLive(withCalls({ call(2), call(1) }), false);
        QCOMPARE(called.size(), 0);
    }
};

QTEST_GUILESS_MAIN(TestStateStore)
#include "tst_statestore.moc"
