#include "connection.h"

#include <QDateTime>
#include <QJsonDocument>
#include <QNetworkReply>
#include <QNetworkRequest>

#include "log.h"

Connection::Connection(const QUrl &eventsUrl, const QUrl &liveUrl, const QString &deviceName, QObject *parent)
    : QObject(parent), m_eventsUrl(eventsUrl), m_liveUrl(liveUrl), m_deviceName(deviceName)
{
    m_nam.setAutoDeleteReplies(true);

    m_retry.setSingleShot(true);
    connect(&m_retry, &QTimer::timeout, this, &Connection::open);

    m_silence.setInterval(45000);
    m_silence.setSingleShot(true);
    connect(&m_silence, &QTimer::timeout, this, [this] {
        qCWarning(lcNet) << "nothing from the server for" << m_silence.interval() / 1000 << "s, dropping the connection";
        if (m_stream)
            m_stream->abort();
    });

    m_readDelay.setInterval(100);
    m_readDelay.setSingleShot(true);
    connect(&m_readDelay, &QTimer::timeout, this, &Connection::readLive);
}

void Connection::start()
{
    open();
}

QNetworkRequest Connection::request(const QUrl &url) const
{
    QNetworkRequest req(url);
    req.setRawHeader("X-Device-Name", m_deviceName.toUtf8());
    req.setRawHeader("X-App-Version", BQTV_VERSION);
    req.setAttribute(QNetworkRequest::CacheLoadControlAttribute, QNetworkRequest::AlwaysNetwork);
    return req;
}

void Connection::open()
{
    m_retry.stop();
    if (m_stream)
        return;
    qCInfo(lcNet).noquote() << "connecting" << m_eventsUrl.toString();
    QNetworkRequest req = request(m_eventsUrl);
    req.setRawHeader("Accept", "text/event-stream");
    m_buffer.clear();
    QNetworkReply *reply = m_nam.get(req);
    m_stream = reply;
    m_silence.start();
    connect(reply, &QNetworkReply::metaDataChanged, this, [this, reply] {
        if (reply != m_stream || m_open)
            return;
        const int status = reply->attribute(QNetworkRequest::HttpStatusCodeAttribute).toInt();
        if (status != 200) {
            qCWarning(lcNet) << "GET /events answered" << status;
            reply->abort();
            return;
        }
        m_open = true;
        m_firstRead = true;
        emit connected();
        readLive();
    });
    connect(reply, &QNetworkReply::readyRead, this, [this, reply] {
        if (reply == m_stream)
            onStreamData();
    });
    connect(reply, &QNetworkReply::finished, this, [this, reply] {
        if (reply != m_stream)
            return;
        const QString reason = reply->error() == QNetworkReply::NoError ? QStringLiteral("stream closed") : reply->errorString();
        lost(reason);
    });
}

void Connection::onStreamData()
{
    m_silence.start();
    m_buffer += m_stream->readAll();
    m_buffer.replace("\r\n", "\n");
    qsizetype end;
    while ((end = m_buffer.indexOf("\n\n")) >= 0) {
        const QByteArray block = m_buffer.left(end);
        m_buffer.remove(0, end + 2);
        for (const QByteArray &line : block.split('\n')) {
            if (!line.startsWith("event:"))
                continue; // data (always empty), comments (keep-alive)
            const QString name = QString::fromUtf8(line.mid(6).trimmed());
            emit event(name);
            if (name == QLatin1String("users"))
                continue; // nothing a TV shows
            qCDebug(lcNet).noquote() << "event" << name;
            if (!m_readDelay.isActive())
                m_readDelay.start(); // one read for the events that arrive together
        }
    }
}

void Connection::readLive()
{
    if (!m_open)
        return;
    if (m_read) {
        m_readAgain = true;
        return;
    }
    m_readDelay.stop();
    const qint64 sentAt = QDateTime::currentMSecsSinceEpoch();
    QNetworkReply *reply = m_nam.get(request(m_liveUrl));
    m_read = reply;
    connect(reply, &QNetworkReply::finished, this, [this, reply, sentAt] {
        if (reply != m_read)
            return;
        m_read = nullptr;
        const qint64 receivedAt = QDateTime::currentMSecsSinceEpoch();
        const int status = reply->attribute(QNetworkRequest::HttpStatusCodeAttribute).toInt();
        QJsonParseError err{};
        const QJsonObject body = status == 200 ? QJsonDocument::fromJson(reply->readAll(), &err).object() : QJsonObject();
        if (status != 200 || err.error != QJsonParseError::NoError) {
            qCWarning(lcNet).noquote() << QStringLiteral("GET /live failed (%1)")
                                              .arg(status ? QString::number(status) : reply->errorString());
            if (m_stream)
                m_stream->abort(); // reconnect as after a lost stream, with backoff
            return;
        }
        m_backoff.reset(); // the server answers: start again from 1 s next time
        const bool first = m_firstRead;
        m_firstRead = false;
        emit live(body, sentAt, receivedAt, first);
        if (m_readAgain) {
            m_readAgain = false;
            readLive();
        }
    });
}

void Connection::reconnectNow()
{
    m_backoff.reset();
    if (m_stream) {
        m_stream->abort(); // lost() schedules the retry with the (reset) backoff
        return;
    }
    open();
}

void Connection::lost(const QString &reason)
{
    m_stream = nullptr;
    m_open = false;
    m_readAgain = false;
    m_silence.stop();
    m_readDelay.stop();
    if (m_read) {
        QNetworkReply *r = m_read;
        m_read = nullptr;
        r->abort();
    }
    if (m_retry.isActive())
        return;
    const int delay = m_backoff.next();
    qCWarning(lcNet).noquote() << QStringLiteral("offline (%1), retry in %2 ms").arg(reason).arg(delay);
    m_retry.start(delay);
    emit disconnected(reason);
}
