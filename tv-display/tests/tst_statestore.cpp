// StateStore: snapshot + events (spec US1, US4, US5; data-model.md DisplayState).
// Fixtures were captured from contracts/mock-server.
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

// A fixture event renumbered after the snapshot (the captured ids are older).
static QJsonObject numbered(const char *name, qint64 id)
{
    QJsonObject e = fixture(name);
    e.insert(QStringLiteral("id"), id);
    return e;
}

class TestStateStore : public QObject
{
    Q_OBJECT

    static constexpr qint64 SnapId = 13; // lastEventId of snapshot.json

private slots:
    void snapshotLoads()
    {
        StateStore s;
        QSignalSpy applied(&s, &StateStore::snapshotApplied);
        QSignalSpy called(&s, &StateStore::called);
        QVERIFY(s.handleMessage(fixture("snapshot.json")));
        QVERIFY(s.hasState());
        QCOMPARE(s.lastEventId(), SnapId);
        QCOMPARE(s.services().size(), 4);
        QCOMPARE(s.displayId(), QStringLiteral("dsp_hall"));
        QVERIFY(s.playlist().isObject());
        QCOMPARE(applied.size(), 1);
        QVERIFY(applied.first().first().toDateTime().isValid());
        QCOMPARE(called.size(), 0); // snapshot contents are never announced
    }

    void defaultsFillMissingSettings()
    {
        StateStore s;
        QJsonObject snap = fixture("snapshot.json");
        QJsonObject data = snap.value(QLatin1String("data")).toObject();
        QJsonObject settings = data.value(QLatin1String("settings")).toObject();
        settings.remove(QStringLiteral("display.callHighlightSec"));
        data.insert(QStringLiteral("settings"), settings);
        snap.insert(QStringLiteral("data"), data);
        s.handleMessage(snap);
        QCOMPARE(s.setting(QStringLiteral("display.callHighlightSec")).toInt(), 8); // from settings.json
    }

    void eventsBeforeSnapshotIgnored()
    {
        StateStore s;
        QVERIFY(!s.handleMessage(numbered("ticket.called.json", 100)));
    }

    void oldAndDuplicateIdsIgnored()
    {
        StateStore s;
        s.handleMessage(fixture("snapshot.json"));
        QSignalSpy called(&s, &StateStore::called);
        QVERIFY(!s.handleMessage(numbered("ticket.called.json", SnapId)));     // already in snapshot
        QVERIFY(s.handleMessage(numbered("ticket.called.json", SnapId + 5)));  // gaps are normal
        QVERIFY(!s.handleMessage(numbered("ticket.called.json", SnapId + 5))); // duplicate
        QVERIFY(!s.handleMessage(numbered("ticket.called.json", SnapId + 2))); // older
        QCOMPARE(called.size(), 1);
        QCOMPARE(s.lastEventId(), SnapId + 5);
    }

    void callAndRecall()
    {
        StateStore s;
        s.handleMessage(fixture("snapshot.json"));
        QSignalSpy called(&s, &StateStore::called);
        s.handleMessage(numbered("ticket.called.json", 20));
        s.handleMessage(numbered("ticket.recalled.json", 21));
        QCOMPARE(called.size(), 2);
        const Call first = called.at(0).first().value<Call>();
        QCOMPARE(first.number, QStringLiteral("A001"));
        QCOMPARE(first.counterNumber, 1);
        QVERIFY(!first.recall);
        QVERIFY(first.calledAt.isValid());
        QVERIFY(called.at(1).first().value<Call>().recall);
        QCOMPARE(s.recentCalls().size(), 2);
        QVERIFY(s.recentCalls().first().recall); // newest first
    }

    void recentCallsCapped()
    {
        StateStore s;
        s.handleMessage(fixture("snapshot.json"));
        for (int i = 0; i < 30; ++i)
            s.handleMessage(numbered("ticket.called.json", 100 + i));
        QCOMPARE(s.recentCalls().size(), StateStore::MaxRecentCalls);
    }

    void queueUpdatedSetsLastCall()
    {
        StateStore s;
        s.handleMessage(fixture("snapshot.json"));
        QSignalSpy queues(&s, &StateStore::queuesChanged);
        s.handleMessage(numbered("queue.updated.json", 30));
        QCOMPARE(queues.size(), 1);
        const QJsonObject q = s.queue(QStringLiteral("svc_cash"));
        QCOMPARE(q.value(QLatin1String("lastCall")).toObject().value(QLatin1String("number")).toString(), QStringLiteral("A001"));
    }

    void dayClosedClearsCalls()
    {
        StateStore s;
        s.handleMessage(fixture("snapshot.json"));
        s.handleMessage(numbered("ticket.called.json", 20));
        s.handleMessage(numbered("queue.updated.json", 21));
        QSignalSpy closed(&s, &StateStore::dayClosed);
        s.handleMessage(numbered("day.closed.json", 22));
        QCOMPARE(closed.size(), 1);
        QVERIFY(s.recentCalls().isEmpty());
        QVERIFY(s.queue(QStringLiteral("svc_cash")).value(QLatin1String("lastCall")).isNull());
    }

    void targetedMessagesOnlyForThisDisplay()
    {
        StateStore s;
        s.handleMessage(fixture("snapshot.json"));
        QSignalSpy cmd(&s, &StateStore::displayCommand);
        QJsonObject msg = fixture("display.command.json"); // captured for another display
        QVERIFY(!s.handleMessage(msg));
        QJsonObject data = msg.value(QLatin1String("data")).toObject();
        data.insert(QStringLiteral("displayId"), QStringLiteral("dsp_hall"));
        msg.insert(QStringLiteral("data"), data);
        QVERIFY(s.handleMessage(msg)); // no id needed
        QCOMPARE(cmd.size(), 1);
        QCOMPARE(cmd.first().first().toString(), QStringLiteral("identify"));
    }

    void playlistChanged()
    {
        StateStore s;
        s.handleMessage(fixture("snapshot.json"));
        QSignalSpy pl(&s, &StateStore::playlistChanged);
        QVERIFY(s.handleMessage(fixture("playlist.changed-null.json")));
        QCOMPARE(pl.size(), 1);
        QVERIFY(s.playlist().isNull());
        QVERIFY(s.handleMessage(fixture("playlist.changed.json")));
        QVERIFY(s.playlist().isObject());
    }

    void settingsChangedKeepsOverrides()
    {
        StateStore s;
        s.handleMessage(fixture("snapshot-override.json")); // this display: layout adsTop
        QCOMPARE(s.setting(QStringLiteral("display.layout")).toString(), QStringLiteral("adsTop"));
        QSignalSpy changed(&s, &StateStore::settingsChanged);
        QJsonObject ev = numbered("settings.changed.json", 1000); // effective layout adsLeft, new ticker
        QVERIFY(s.handleMessage(ev));
        QCOMPARE(changed.size(), 1);
        QCOMPARE(s.setting(QStringLiteral("display.layout")).toString(), QStringLiteral("adsTop"));
        QCOMPARE(s.setting(QStringLiteral("display.tickerText")).toMap().value(QStringLiteral("fr")).toString(),
                 QStringLiteral("Bienvenue"));
    }

    void unknownServiceAsksResyncOnce()
    {
        StateStore s;
        s.handleMessage(fixture("snapshot.json"));
        QSignalSpy resync(&s, &StateStore::resyncNeeded);
        for (int i = 0; i < 3; ++i) {
            QJsonObject ev = numbered("queue.updated.json", 50 + i);
            QJsonObject data = ev.value(QLatin1String("data")).toObject();
            QJsonObject q = data.value(QLatin1String("queue")).toObject();
            q.insert(QStringLiteral("serviceId"), QStringLiteral("svc_new"));
            data.insert(QStringLiteral("queue"), q);
            ev.insert(QStringLiteral("data"), data);
            s.handleMessage(ev);
        }
        QCOMPARE(resync.size(), 1);
        s.handleMessage(fixture("snapshot.json")); // a fresh snapshot clears the flag
        QJsonObject ev = numbered("ticket.called.json", 60);
        QJsonObject data = ev.value(QLatin1String("data")).toObject();
        QJsonObject t = data.value(QLatin1String("ticket")).toObject();
        t.insert(QStringLiteral("serviceId"), QStringLiteral("svc_other"));
        data.insert(QStringLiteral("ticket"), t);
        ev.insert(QStringLiteral("data"), data);
        s.handleMessage(ev);
        QCOMPARE(resync.size(), 2);
    }

    void persistenceRoundTrip()
    {
        StateStore a;
        a.handleMessage(fixture("snapshot.json"));
        a.handleMessage(numbered("ticket.called.json", 20));
        a.handleMessage(numbered("queue.updated.json", 21));
        const QJsonObject saved = a.toJson();

        StateStore b;
        QSignalSpy called(&b, &StateStore::called);
        QSignalSpy applied(&b, &StateStore::snapshotApplied);
        QVERIFY(b.fromJson(saved));
        QVERIFY(b.hasState());
        QCOMPARE(b.lastEventId(), qint64(21));
        QCOMPARE(b.recentCalls().size(), 1);
        QCOMPARE(b.recentCalls().first().number, QStringLiteral("A001"));
        QCOMPARE(b.playlist(), a.playlist());
        QCOMPARE(b.settings(), a.settings());
        QCOMPARE(called.size(), 0);  // nothing is announced again
        QCOMPARE(applied.size(), 0); // and it does not count as being online
        QVERIFY(!b.fromJson(QJsonObject{}));
    }

    void rowsPerServiceAndGlobal()
    {
        StateStore s;
        s.handleMessage(fixture("snapshot.json"));
        s.handleMessage(numbered("queue.updated.json", 20));
        const QVariantList perService = Rows::calls(s);
        QCOMPARE(perService.size(), 4); // one row per active service
        QCOMPARE(perService.first().toMap().value(QStringLiteral("number")).toString(), QStringLiteral("A001"));

        QJsonObject ev = numbered("settings.changed.json", 21);
        QJsonObject data = ev.value(QLatin1String("data")).toObject();
        QJsonObject eff = data.value(QLatin1String("effective")).toObject();
        eff.insert(QStringLiteral("display.recentCallsMode"), QStringLiteral("global"));
        eff.insert(QStringLiteral("display.recentCallsCount"), 3);
        data.insert(QStringLiteral("effective"), eff);
        ev.insert(QStringLiteral("data"), data);
        s.handleMessage(ev);
        for (int i = 0; i < 5; ++i)
            s.handleMessage(numbered("ticket.called.json", 30 + i));
        QCOMPARE(Rows::calls(s).size(), 3); // last N
        QCOMPARE(Rows::queues(s).size(), 4);
    }
};

QTEST_GUILESS_MAIN(TestStateStore)
#include "tst_statestore.moc"
