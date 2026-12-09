// ad_cache: download, sha256 check, resume with Range, cleanup (spec US3, research R8).
#include <QCryptographicHash>
#include <QDir>
#include <QSignalSpy>
#include <QTcpServer>
#include <QTcpSocket>
#include <QTemporaryDir>
#include <QTest>

#include "adcache.h"

// Minimal HTTP server for one file. Modes:
//   ok      serves the body (honours Range)
//   cut     first request: sends half the body, then closes; later: ok
//   corrupt serves other bytes than the published hash
class file_server : public QTcpServer
{
    Q_OBJECT
public:
    QByteArray body;
    QString mode = QStringLiteral("ok");
    QList<QByteArray> ranges; // Range header of each request ("" if none)

    file_server()
    {
        connect(this, &QTcpServer::newConnection, this, [this] {
            while (QTcpSocket *s = nextPendingConnection()) {
                connect(s, &QTcpSocket::readyRead, this, [this, s] { on_request(s); });
                connect(s, &QTcpSocket::disconnected, s, &QObject::deleteLater);
            }
        });
    }

private:
    void on_request(QTcpSocket *s)
    {
        QByteArray &buf = pending[s];
        buf += s->readAll();
        if (!buf.contains("\r\n\r\n"))
            return;
        QByteArray range;
        for (const QByteArray &line : buf.split('\n'))
            if (line.toLower().startsWith("range:"))
                range = line.mid(6).trimmed();
        pending.remove(s);
        ranges << range;

        QByteArray data = mode == QLatin1String("corrupt") ? QByteArray(body.size(), 'x') : body;
        qint64 start = 0;
        if (range.startsWith("bytes="))
            start = range.mid(6, range.indexOf('-') - 6).toLongLong();
        if (start >= data.size() && start > 0) {
            s->write("HTTP/1.1 416 Range Not Satisfiable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
            s->disconnectFromHost();
            return;
        }
        const QByteArray part = data.mid(start);
        QByteArray head = start > 0 ? "HTTP/1.1 206 Partial Content\r\n" : "HTTP/1.1 200 OK\r\n";
        head += "Content-Type: image/png\r\nConnection: close\r\nContent-Length: " + QByteArray::number(part.size()) + "\r\n";
        if (start > 0)
            head += "Content-Range: bytes " + QByteArray::number(start) + '-' + QByteArray::number(data.size() - 1) + '/'
                    + QByteArray::number(data.size()) + "\r\n";
        head += "\r\n";
        s->write(head);
        if (mode == QLatin1String("cut")) {
            mode = QStringLiteral("ok");
            s->write(part.left(part.size() / 2));
            s->flush();
            s->abort(); // connection lost in the middle
            return;
        }
        s->write(part);
        s->disconnectFromHost();
    }
    QHash<QTcpSocket *, QByteArray> pending;
};

class test_ad_cache : public QObject
{
    Q_OBJECT
    QByteArray body;
    QString hash;

    std::unique_ptr<ad_cache> make(const QString &dir, file_server &srv)
    {
        const quint16 port = srv.serverPort();
        auto c = std::make_unique<ad_cache>(dir, [port](const QString &rel) {
            return QUrl(QStringLiteral("http://127.0.0.1:%1").arg(port)).resolved(QUrl(rel));
        });
        c->set_retry_delays(50, 200);
        return c;
    }

private slots:
    void initTestCase()
    {
        for (int i = 0; i < 200000; ++i)
            body.append(char(i * 7 % 251));
        hash = QString::fromLatin1(QCryptographicHash::hash(body, QCryptographicHash::Sha256).toHex());
    }

    void downloads_and_verifies()
    {
        QTemporaryDir dir;
        file_server srv;
        srv.body = body;
        QVERIFY(srv.listen(QHostAddress::LocalHost));
        auto c = make(dir.path(), srv);
        QSignalSpy ready(c.get(), &ad_cache::ready);
        c->want({ { hash, QStringLiteral("/ads/a/file") } });
        QVERIFY(ready.wait(5000));
        QVERIFY(c->has(hash));
        QFile f(c->path_for(hash));
        QVERIFY(f.open(QIODevice::ReadOnly));
        QCOMPARE(f.readAll(), body);
        // Already verified: never downloaded again.
        c->want({ { hash, QStringLiteral("/ads/a/file") } });
        QTest::qWait(100);
        QCOMPARE(srv.ranges.size(), 1);
    }

    void mismatch_discarded()
    {
        QTemporaryDir dir;
        file_server srv;
        srv.body = body;
        srv.mode = QStringLiteral("corrupt");
        QVERIFY(srv.listen(QHostAddress::LocalHost));
        auto c = make(dir.path(), srv);
        QSignalSpy ready(c.get(), &ad_cache::ready);
        c->want({ { hash, QStringLiteral("/f") } });
        QTRY_VERIFY_WITH_TIMEOUT(srv.ranges.size() >= 2, 5000); // retried
        QCOMPARE(ready.size(), 0);
        QVERIFY(!c->has(hash));
        srv.mode = QStringLiteral("ok"); // the server is fixed: next retry succeeds
        QVERIFY(ready.wait(5000));
        QVERIFY(c->has(hash));
    }

    void resumes_with_range()
    {
        QTemporaryDir dir;
        file_server srv;
        srv.body = body;
        srv.mode = QStringLiteral("cut");
        QVERIFY(srv.listen(QHostAddress::LocalHost));
        auto c = make(dir.path(), srv);
        QSignalSpy ready(c.get(), &ad_cache::ready);
        c->want({ { hash, QStringLiteral("/f") } });
        QVERIFY(ready.wait(5000));
        QCOMPARE(srv.ranges.size(), 2);
        QVERIFY(srv.ranges.at(0).isEmpty());
        QVERIFY2(srv.ranges.at(1).startsWith("bytes="), srv.ranges.at(1).constData());
        QVERIFY(srv.ranges.at(1).mid(6).chopped(1).toLongLong() > 0); // "bytes=N-"
        QFile f(c->path_for(hash));
        QVERIFY(f.open(QIODevice::ReadOnly));
        QCOMPARE(f.readAll(), body);
    }

    void rejects_bad_hash_names()
    {
        QVERIFY(ad_cache::is_valid_sha(hash));
        QVERIFY(!ad_cache::is_valid_sha(QStringLiteral("../../etc/passwd")));
        QVERIFY(!ad_cache::is_valid_sha(hash.toUpper()));
        QTemporaryDir dir;
        file_server srv;
        QVERIFY(srv.listen(QHostAddress::LocalHost));
        auto c = make(dir.path(), srv);
        c->want({ { QStringLiteral("../evil"), QStringLiteral("/f") } });
        QTest::qWait(100);
        QVERIFY(srv.ranges.isEmpty());
    }

    void retain_and_clear()
    {
        QTemporaryDir dir;
        file_server srv;
        srv.body = body;
        QVERIFY(srv.listen(QHostAddress::LocalHost));
        auto c = make(dir.path(), srv);
        const QString other = QString(64, QLatin1Char('a'));
        QFile stale(QDir(dir.path()).filePath(other));
        QVERIFY(stale.open(QIODevice::WriteOnly));
        stale.close();
        QSignalSpy ready(c.get(), &ad_cache::ready);
        c->want({ { hash, QStringLiteral("/f") } });
        QVERIFY(ready.wait(5000));
        c->retain({ hash });
        QVERIFY(!QFile::exists(stale.fileName()));
        QVERIFY(c->has(hash));

        c->clear(); // display.command clearCache: delete, then download again
        QVERIFY(!c->has(hash) || ready.size() > 1);
        QVERIFY(ready.wait(5000));
        QVERIFY(c->has(hash));
        QCOMPARE(srv.ranges.size(), 2);
    }
};

QTEST_GUILESS_MAIN(test_ad_cache)
#include "tst_adcache.moc"
