#include "connection.h"

#include <QDateTime>
#include <QJsonDocument>
#include <QNetworkRequest>

#include "log.h"

Connection::Connection(const QUrl &url, const QString &deviceName, QObject *parent)
    : QObject(parent), m_url(url), m_deviceName(deviceName)
{
    m_retry.setSingleShot(true);
    connect(&m_retry, &QTimer::timeout, this, &Connection::open);

    m_ping.setInterval(20000);
    connect(&m_ping, &QTimer::timeout, this, &Connection::sendPing);

    m_silence.setInterval(45000);
    m_silence.setSingleShot(true);
    connect(&m_silence, &QTimer::timeout, this, [this] {
        qCWarning(lcNet) << "no message for" << m_silence.interval() / 1000 << "s, dropping the connection";
        m_ws.abort();
    });

    connect(&m_ws, &QWebSocket::connected, this, [this] {
        m_gotMessage = false;
        m_silence.start();
        m_ping.start();
        emit connected();
    });
    connect(&m_ws, &QWebSocket::textMessageReceived, this, &Connection::onText);
    connect(&m_ws, &QWebSocket::pong, this, [this] { m_silence.start(); });
    // A failed connection attempt never emits disconnected(), but it always ends
    // in UnconnectedState: handle both cases there.
    connect(&m_ws, &QWebSocket::stateChanged, this, [this](QAbstractSocket::SocketState s) {
        if (s == QAbstractSocket::UnconnectedState)
            onDisconnected();
    });
}

void Connection::start()
{
    open();
}

void Connection::open()
{
    m_retry.stop();
    qCInfo(lcNet).noquote() << "connecting" << m_url.toString();
    QNetworkRequest req(m_url);
    req.setRawHeader("X-Device-Name", m_deviceName.toUtf8());
    req.setRawHeader("X-App-Version", BQTV_VERSION);
    m_ws.open(req);
}

void Connection::reconnectNow()
{
    m_backoff.reset();
    if (m_ws.state() == QAbstractSocket::UnconnectedState) {
        open();
        return;
    }
    // onDisconnected() will schedule the retry with the (reset) backoff.
    m_ws.close(QWebSocketProtocol::CloseCodeNormal, QStringLiteral("reload"));
}

void Connection::sendResync()
{
    if (isConnected())
        m_ws.sendTextMessage(QStringLiteral(R"({"type":"resync"})"));
}

void Connection::sendPing()
{
    if (!isConnected())
        return;
    const QString nonce = QString::number(++m_nonce);
    m_pings.insert(nonce, QDateTime::currentMSecsSinceEpoch());
    if (m_pings.size() > 10) // forget pings that never got an answer
        m_pings.clear();
    const QJsonObject ping{ { QStringLiteral("type"), QStringLiteral("ping") },
                            { QStringLiteral("data"), QJsonObject{ { QStringLiteral("nonce"), nonce } } } };
    m_ws.sendTextMessage(QString::fromUtf8(QJsonDocument(ping).toJson(QJsonDocument::Compact)));
}

void Connection::onText(const QString &text)
{
    m_silence.start();
    if (!m_gotMessage) {
        m_gotMessage = true;
        m_backoff.reset(); // the server answers: start again from 1 s next time
    }
    QJsonParseError err{};
    const QJsonObject msg = QJsonDocument::fromJson(text.toUtf8(), &err).object();
    if (err.error != QJsonParseError::NoError) {
        qCWarning(lcNet) << "invalid JSON from server:" << err.errorString();
        return;
    }
    const QString type = msg.value(QLatin1String("type")).toString();
    if (type == QLatin1String("pong")) {
        const QJsonObject data = msg.value(QLatin1String("data")).toObject();
        const qint64 sent = m_pings.take(data.value(QLatin1String("nonce")).toString());
        if (sent > 0)
            emit pong(QDateTime::fromString(data.value(QLatin1String("serverTime")).toString(), Qt::ISODateWithMs),
                      sent, QDateTime::currentMSecsSinceEpoch());
        return;
    }
    if (type == QLatin1String("error")) {
        const QJsonObject e = msg.value(QLatin1String("data")).toObject();
        qCWarning(lcNet).noquote() << "server error" << e.value(QLatin1String("code")).toString()
                                   << e.value(QLatin1String("message")).toVariant().toString();
        return;
    }
    emit message(msg);
}

void Connection::onDisconnected()
{
    m_ping.stop();
    m_silence.stop();
    m_pings.clear();
    QString reason = m_ws.closeReason();
    if (reason.isEmpty())
        reason = m_ws.errorString();
    if (reason.isEmpty())
        reason = QStringLiteral("closed");
    if (m_retry.isActive())
        return;
    const int delay = m_backoff.next();
    qCWarning(lcNet).noquote() << QStringLiteral("offline (%1), retry in %2 ms").arg(reason).arg(delay);
    m_retry.start(delay);
    emit disconnected(reason);
}
