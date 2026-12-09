// Against a running Go API (BQ_API_URL, e.g. http://127.0.0.1:8080) with at
// least one active service; skipped without it.
#include <QJsonArray>
#include <QSignalSpy>
#include <QTest>

#include "api_client.h"

class tst_api_client : public QObject
{
    Q_OBJECT

    QString m_url = qEnvironmentVariable("BQ_API_URL");

private slots:
    void initTestCase()
    {
        if (m_url.isEmpty())
            QSKIP("BQ_API_URL not set");
    }

    void reads_live_and_issues_a_ticket()
    {
        api_client api(m_url, 0);
        QSignalSpy live(&api, &api_client::live_changed);
        api.start();
        QVERIFY(live.wait(10000));
        QVERIFY(api.online());
        QVERIFY(api.branch_id() > 0);
        const QJsonArray services = api.live().value(QLatin1String("services")).toArray();
        QVERIFY(!services.isEmpty());
        QVERIFY(api.live().contains(QLatin1String("server_time")));

        const int service_id = services.first().toObject().value(QLatin1String("id")).toInt();
        api_client::issue_result result;
        bool done = false;
        api.issue_ticket(service_id, 0, QStringLiteral("fr"), [&](const api_client::issue_result &r) {
            result = r;
            done = true;
        });
        QTRY_VERIFY_WITH_TIMEOUT(done, 10000);
        QVERIFY2(result.ok, qPrintable(result.error_code));
        QVERIFY(!result.ticket.value(QLatin1String("number")).toString().isEmpty());
        QVERIFY(result.ticket.value(QLatin1String("position")).isDouble());

        // The new ticket sends a "tickets" event: /live is read again.
        live.clear();
        QVERIFY(live.wait(10000));
    }

    void a_bad_service_is_an_error_code()
    {
        api_client api(m_url, 0);
        QSignalSpy live(&api, &api_client::live_changed);
        api.start();
        QVERIFY(live.wait(10000));
        api_client::issue_result result;
        bool done = false;
        api.issue_ticket(999999, 0, QStringLiteral("fr"), [&](const api_client::issue_result &r) {
            result = r;
            done = true;
        });
        QTRY_VERIFY_WITH_TIMEOUT(done, 10000);
        QVERIFY(!result.ok);
        QCOMPARE(result.error_code, QStringLiteral("validation_failed"));
    }

    void no_server_is_offline()
    {
        api_client api(QStringLiteral("http://127.0.0.1:1"), 1);
        api_client::issue_result result;
        bool done = false;
        api.issue_ticket(1, 0, QStringLiteral("fr"), [&](const api_client::issue_result &r) {
            result = r;
            done = true;
        });
        QTRY_VERIFY_WITH_TIMEOUT(done, 10000);
        QCOMPARE(result.error_code, QStringLiteral("offline"));
    }
};

QTEST_GUILESS_MAIN(tst_api_client)
#include "tst_api_client.moc"
