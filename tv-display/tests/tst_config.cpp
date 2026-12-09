// Config: file + command line + BQ_OUTPUT, stable display key, URLs (contracts/config.md).
#include <QFile>
#include <QTemporaryDir>
#include <QTest>
#include <QUrlQuery>

#include "config.h"

class TestConfig : public QObject
{
    Q_OBJECT
    QTemporaryDir tmp;
    int confCount = 0;

    QString write(const QString &name, const QByteArray &content)
    {
        QFile f(tmp.filePath(name));
        if (!f.open(QIODevice::WriteOnly))
            qFatal("cannot write %s", qPrintable(f.fileName()));
        f.write(content);
        return f.fileName();
    }
    QString conf(const QString &dataDir, const QByteArray &extra = {})
    {
        // A new file each time: QSettings caches a file by path and can miss a rewrite
        // of the same size made within the same second.
        return write(QStringLiteral("tv-%1.conf").arg(++confCount), "[server]\nurl=http://10.0.0.5:8080\nbranchId=br_central\n"
                                                "[paths]\ndataDir=" + dataDir.toUtf8() + "\n" + extra);
    }

private slots:
    void initTestCase() { write(QStringLiteral("machine-id"), "0123456789abcdef\n"); }

    void keyFromMachineAndOutput()
    {
        QTemporaryDir data;
        QProcessEnvironment env;
        env.insert(QStringLiteral("BQ_OUTPUT"), QStringLiteral("HDMI-A-1"));
        const Config c = Config::load(conf(data.path()), {}, env, tmp.filePath(QStringLiteral("machine-id")));
        QCOMPARE(c.displayKey, QStringLiteral("0123456789abcdef-HDMI-A-1"));
        QCOMPARE(c.branchId, QStringLiteral("br_central"));
    }

    void keyIsKeptWhenTheOutputChanges()
    {
        QTemporaryDir data;
        QProcessEnvironment env;
        env.insert(QStringLiteral("BQ_OUTPUT"), QStringLiteral("HDMI-A-1"));
        const QString mid = tmp.filePath(QStringLiteral("machine-id"));
        const Config first = Config::load(conf(data.path()), {}, env, mid);
        // Started with the TV unplugged: output unknown. The key must not change.
        const Config second = Config::load(conf(data.path()), {}, QProcessEnvironment(), mid);
        QCOMPARE(second.displayKey, first.displayKey);
    }

    void explicitKeyWins()
    {
        QTemporaryDir data;
        const QString mid = tmp.filePath(QStringLiteral("machine-id"));
        QCOMPARE(Config::load(conf(data.path(), "[display]\ndisplayKey=hall-tv\n"), {}, {}, mid).displayKey,
                 QStringLiteral("hall-tv"));
        QCOMPARE(Config::load(conf(data.path()), { {}, {}, QStringLiteral("cli-key") }, {}, mid).displayKey,
                 QStringLiteral("cli-key"));
    }

    void commandLineOverridesFile()
    {
        QTemporaryDir data;
        const Config c = Config::load(conf(data.path()),
                                      { QStringLiteral("https://srv.bank"), QStringLiteral("br_east"), {} }, {},
                                      tmp.filePath(QStringLiteral("machine-id")));
        QCOMPARE(c.serverUrl, QUrl(QStringLiteral("https://srv.bank")));
        QCOMPARE(c.branchId, QStringLiteral("br_east"));
        QCOMPARE(c.eventsUrl().scheme(), QStringLiteral("https"));
        QCOMPARE(c.liveUrl().host(), QStringLiteral("srv.bank"));
    }

    void urls()
    {
        QTemporaryDir data;
        Config c = Config::load(conf(data.path()), { {}, {}, QStringLiteral("k 1") }, {},
                                tmp.filePath(QStringLiteral("machine-id")));
        // The API is at the root of the server, as the Go API serves it.
        const QUrl events = c.eventsUrl();
        QCOMPARE(events.scheme(), QStringLiteral("http"));
        QCOMPARE(events.port(), 8080);
        QCOMPARE(events.path(), QStringLiteral("/events"));
        QCOMPARE(QUrlQuery(events).queryItemValue(QStringLiteral("monitor"), QUrl::FullyDecoded), QStringLiteral("k 1"));
        const QUrl live = c.liveUrl();
        QCOMPARE(live.path(), QStringLiteral("/live"));
        const QUrlQuery q(live);
        QCOMPARE(q.queryItemValue(QStringLiteral("client")), QStringLiteral("display"));
        QCOMPARE(q.queryItemValue(QStringLiteral("branchId")), QStringLiteral("br_central"));
        QCOMPARE(q.queryItemValue(QStringLiteral("displayKey"), QUrl::FullyDecoded), QStringLiteral("k 1"));
        QCOMPARE(c.resolve(QStringLiteral("/ads/a1/file")).toString(), QStringLiteral("http://10.0.0.5:8080/ads/a1/file"));
        c.branchId.clear(); // single-branch server
        QVERIFY(!QUrlQuery(c.liveUrl()).hasQueryItem(QStringLiteral("branchId")));
    }

    void missingFileGivesDefaults()
    {
        const Config c = Config::load(tmp.filePath(QStringLiteral("nope.conf")), { {}, {}, QStringLiteral("k") });
        QCOMPARE(c.serverUrl, QUrl(QStringLiteral("http://127.0.0.1")));
        QCOMPARE(c.voiceDir, QStringLiteral("/usr/share/bank-queue/tv/voice"));
    }
};

QTEST_GUILESS_MAIN(TestConfig)
#include "tst_config.moc"
