// Config: file + command line + BQ_OUTPUT, stable display key, URLs (contracts/config.md).
#include <QFile>
#include <QTemporaryDir>
#include <QTest>
#include <QUrlQuery>

#include "config.h"

class test_config : public QObject
{
    Q_OBJECT
    QTemporaryDir tmp;
    int conf_count = 0;

    QString write(const QString &name, const QByteArray &content)
    {
        QFile f(tmp.filePath(name));
        if (!f.open(QIODevice::WriteOnly))
            qFatal("cannot write %s", qPrintable(f.fileName()));
        f.write(content);
        return f.fileName();
    }
    QString conf(const QString &data_dir, const QByteArray &extra = {})
    {
        // A new file each time: QSettings caches a file by path and can miss a rewrite
        // of the same size made within the same second.
        return write(QStringLiteral("tv-%1.conf").arg(++conf_count), "[server]\nurl=http://10.0.0.5:8080\nbranch_id=br_central\n"
                                                "[paths]\ndata_dir=" + data_dir.toUtf8() + "\n" + extra);
    }

private slots:
    void initTestCase() { write(QStringLiteral("machine-id"), "0123456789abcdef\n"); }

    void key_from_machine_and_output()
    {
        QTemporaryDir data;
        QProcessEnvironment env;
        env.insert(QStringLiteral("BQ_OUTPUT"), QStringLiteral("HDMI-A-1"));
        const config_t c = config_t::load(conf(data.path()), {}, env, tmp.filePath(QStringLiteral("machine-id")));
        QCOMPARE(c.display_key, QStringLiteral("0123456789abcdef-HDMI-A-1"));
        QCOMPARE(c.branch_id, QStringLiteral("br_central"));
    }

    void key_is_kept_when_the_output_changes()
    {
        QTemporaryDir data;
        QProcessEnvironment env;
        env.insert(QStringLiteral("BQ_OUTPUT"), QStringLiteral("HDMI-A-1"));
        const QString mid = tmp.filePath(QStringLiteral("machine-id"));
        const config_t first = config_t::load(conf(data.path()), {}, env, mid);
        // Started with the TV unplugged: output unknown. The key must not change.
        const config_t second = config_t::load(conf(data.path()), {}, QProcessEnvironment(), mid);
        QCOMPARE(second.display_key, first.display_key);
    }

    void explicit_key_wins()
    {
        QTemporaryDir data;
        const QString mid = tmp.filePath(QStringLiteral("machine-id"));
        QCOMPARE(config_t::load(conf(data.path(), "[display]\ndisplay_key=hall-tv\n"), {}, {}, mid).display_key,
                 QStringLiteral("hall-tv"));
        QCOMPARE(config_t::load(conf(data.path()), { {}, {}, QStringLiteral("cli-key") }, {}, mid).display_key,
                 QStringLiteral("cli-key"));
    }

    void command_line_overrides_file()
    {
        QTemporaryDir data;
        const config_t c = config_t::load(conf(data.path()),
                                      { QStringLiteral("https://srv.bank"), QStringLiteral("br_east"), {} }, {},
                                      tmp.filePath(QStringLiteral("machine-id")));
        QCOMPARE(c.server_url, QUrl(QStringLiteral("https://srv.bank")));
        QCOMPARE(c.branch_id, QStringLiteral("br_east"));
        QCOMPARE(c.events_url().scheme(), QStringLiteral("https"));
        QCOMPARE(c.live_url().host(), QStringLiteral("srv.bank"));
    }

    void urls()
    {
        QTemporaryDir data;
        config_t c = config_t::load(conf(data.path()), { {}, {}, QStringLiteral("k 1") }, {},
                                tmp.filePath(QStringLiteral("machine-id")));
        // The API is at the root of the server, as the Go API serves it.
        const QUrl events = c.events_url();
        QCOMPARE(events.scheme(), QStringLiteral("http"));
        QCOMPARE(events.port(), 8080);
        QCOMPARE(events.path(), QStringLiteral("/events"));
        QCOMPARE(QUrlQuery(events).queryItemValue(QStringLiteral("monitor"), QUrl::FullyDecoded), QStringLiteral("k 1"));
        const QUrl live = c.live_url();
        QCOMPARE(live.path(), QStringLiteral("/live"));
        const QUrlQuery q(live);
        QCOMPARE(q.queryItemValue(QStringLiteral("client")), QStringLiteral("display"));
        QCOMPARE(q.queryItemValue(QStringLiteral("branch_id")), QStringLiteral("br_central"));
        QCOMPARE(q.queryItemValue(QStringLiteral("display_key"), QUrl::FullyDecoded), QStringLiteral("k 1"));
        QCOMPARE(c.resolve(QStringLiteral("/ads/a1/file")).toString(), QStringLiteral("http://10.0.0.5:8080/ads/a1/file"));
        c.branch_id.clear(); // single-branch server
        QVERIFY(!QUrlQuery(c.live_url()).hasQueryItem(QStringLiteral("branch_id")));
    }

    void missing_file_gives_defaults()
    {
        const config_t c = config_t::load(tmp.filePath(QStringLiteral("nope.conf")), { {}, {}, QStringLiteral("k") });
        QCOMPARE(c.server_url, QUrl(QStringLiteral("http://127.0.0.1")));
        QCOMPARE(c.voice_dir, QStringLiteral("/usr/share/bank-queue/tv/voice"));
    }
};

QTEST_GUILESS_MAIN(test_config)
#include "tst_config.moc"
