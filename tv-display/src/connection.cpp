#include "connection.h"

#include <QDateTime>
#include <QJsonDocument>
#include <QNetworkReply>
#include <QNetworkRequest>

#include "log.h"

connection::connection(const QUrl &events_url, const QUrl &live_url, const QString &device_name, QObject *parent)
    : QObject(parent), m_events_url(events_url), m_live_url(live_url), m_device_name(device_name)
{
    m_nam.setAutoDeleteReplies(true);

    m_retry.setSingleShot(true);
    connect(&m_retry, &QTimer::timeout, this, &connection::open);

    m_silence.setInterval(45000);
    m_silence.setSingleShot(true);
    connect(&m_silence, &QTimer::timeout, this, [this] {
        qCWarning(lc_net) << "nothing from the server for" << m_silence.interval() / 1000 << "s, dropping the connection";
        if (m_stream)
            m_stream->abort();
    });

    m_read_delay.setInterval(100);
    m_read_delay.setSingleShot(true);
    connect(&m_read_delay, &QTimer::timeout, this, &connection::read_live);
}

void connection::start()
{
    open();
}

QNetworkRequest connection::request(const QUrl &url) const
{
    QNetworkRequest req(url);
    req.setRawHeader("X-Device-Name", m_device_name.toUtf8());
    req.setRawHeader("X-App-Version", BQTV_VERSION);
    req.setAttribute(QNetworkRequest::CacheLoadControlAttribute, QNetworkRequest::AlwaysNetwork);
    return req;
}

void connection::open()
{
    m_retry.stop();
    if (m_stream)
        return;
    qCInfo(lc_net).noquote() << "connecting" << m_events_url.toString();
    QNetworkRequest req = request(m_events_url);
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
            qCWarning(lc_net) << "GET /events answered" << status;
            reply->abort();
            return;
        }
        m_open = true;
        m_first_read = true;
        emit connected();
        read_live();
    });
    connect(reply, &QNetworkReply::readyRead, this, [this, reply] {
        if (reply == m_stream)
            on_stream_data();
    });
    connect(reply, &QNetworkReply::finished, this, [this, reply] {
        if (reply != m_stream)
            return;
        const QString reason = reply->error() == QNetworkReply::NoError ? QStringLiteral("stream closed") : reply->errorString();
        lost(reason);
    });
}

void connection::on_stream_data()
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
            qCDebug(lc_net).noquote() << "event" << name;
            if (!m_read_delay.isActive())
                m_read_delay.start(); // one read for the events that arrive together
        }
    }
}

void connection::read_live()
{
    if (!m_open)
        return;
    if (m_read) {
        m_read_again = true;
        return;
    }
    m_read_delay.stop();
    const qint64 sent_at = QDateTime::currentMSecsSinceEpoch();
    QNetworkReply *reply = m_nam.get(request(m_live_url));
    m_read = reply;
    connect(reply, &QNetworkReply::finished, this, [this, reply, sent_at] {
        if (reply != m_read)
            return;
        m_read = nullptr;
        const qint64 received_at = QDateTime::currentMSecsSinceEpoch();
        const int status = reply->attribute(QNetworkRequest::HttpStatusCodeAttribute).toInt();
        QJsonParseError err{};
        const QJsonObject body = status == 200 ? QJsonDocument::fromJson(reply->readAll(), &err).object() : QJsonObject();
        if (status != 200 || err.error != QJsonParseError::NoError) {
            qCWarning(lc_net).noquote() << QStringLiteral("GET /live failed (%1)")
                                              .arg(status ? QString::number(status) : reply->errorString());
            if (m_stream)
                m_stream->abort(); // reconnect as after a lost stream, with backoff
            return;
        }
        m_backoff.reset(); // the server answers: start again from 1 s next time
        const bool first = m_first_read;
        m_first_read = false;
        emit live(body, sent_at, received_at, first);
        if (m_read_again) {
            m_read_again = false;
            read_live();
        }
    });
}

void connection::reconnect_now()
{
    m_backoff.reset();
    if (m_stream) {
        m_stream->abort(); // lost() schedules the retry with the (reset) backoff
        return;
    }
    open();
}

void connection::lost(const QString &reason)
{
    m_stream = nullptr;
    m_open = false;
    m_read_again = false;
    m_silence.stop();
    m_read_delay.stop();
    if (m_read) {
        QNetworkReply *r = m_read;
        m_read = nullptr;
        r->abort();
    }
    if (m_retry.isActive())
        return;
    const int delay = m_backoff.next();
    qCWarning(lc_net).noquote() << QStringLiteral("offline (%1), retry in %2 ms").arg(reason).arg(delay);
    m_retry.start(delay);
    emit disconnected(reason);
}
