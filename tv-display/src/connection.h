#pragma once
// WebSocket link to the branch server as a display (contracts README §2, §7).
// Sends only ping and resync. Reconnects with backoff 1 s → 30 s and treats
// 45 s without any message as a lost connection.
#include <QHash>
#include <QJsonObject>
#include <QObject>
#include <QTimer>
#include <QUrl>
#include <QWebSocket>

#include "backoff.h"

class Connection : public QObject
{
    Q_OBJECT
public:
    Connection(const QUrl &url, const QString &deviceName, QObject *parent = nullptr);

    void start();
    void reconnectNow();   // display.command "reload"
    void sendResync();
    bool isConnected() const { return m_ws.state() == QAbstractSocket::ConnectedState; }

    // Tests and tuning
    void setTimings(int pingMs, int silenceMs) { m_ping.setInterval(pingMs); m_silence.setInterval(silenceMs); }
    void setBackoff(const Backoff &b) { m_backoff = b; }

signals:
    void message(const QJsonObject &msg);      // every message except pong
    void connected();
    void disconnected(const QString &reason);
    void pong(const QDateTime &serverTime, qint64 sentAtMs, qint64 receivedAtMs);

private:
    void open();
    void onText(const QString &text);
    void onDisconnected();
    void sendPing();

    QUrl m_url;
    QString m_deviceName;
    QWebSocket m_ws;
    Backoff m_backoff;
    QTimer m_retry, m_ping, m_silence;
    QHash<QString, qint64> m_pings; // nonce → local send time
    quint64 m_nonce = 0;
    bool m_gotMessage = false;
};
