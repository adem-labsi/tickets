#pragma once
// Link to the branch server as a display (contracts/README.md §2, §7):
// - GET /events?monitor=<displayKey>, Server-Sent Events naming the table that changed; the
//   display is online for the server while this stream is open;
// - GET /live when the stream opens and shortly after each event (one read for a burst).
// Reconnects with backoff 1 s → 30 s (back to 1 s after a good read) and treats 45 s without
// any byte (the server sends a keep-alive comment every 25 s) as a lost connection.
#include <QJsonObject>
#include <QNetworkAccessManager>
#include <QObject>
#include <QPointer>
#include <QTimer>
#include <QUrl>

#include "backoff.h"

class QNetworkReply;

class Connection : public QObject
{
    Q_OBJECT
public:
    Connection(const QUrl &eventsUrl, const QUrl &liveUrl, const QString &deviceName, QObject *parent = nullptr);

    void start();
    void reconnectNow(); // display command "reload"
    void readLive();     // read /live now (or once the read in progress ends)
    bool isConnected() const { return m_open; }

    // Tests and tuning
    void setTimings(int silenceMs, int readDelayMs) { m_silence.setInterval(silenceMs); m_readDelay.setInterval(readDelayMs); }
    void setBackoff(const Backoff &b) { m_backoff = b; }

signals:
    void connected();
    void disconnected(const QString &reason);
    void event(const QString &name);
    // A /live answer. first: the first read since the stream (re)opened.
    void live(const QJsonObject &live, qint64 sentAtMs, qint64 receivedAtMs, bool first);

private:
    void open();
    QNetworkRequest request(const QUrl &url) const;
    void onStreamData();
    void lost(const QString &reason);

    QUrl m_eventsUrl, m_liveUrl;
    QString m_deviceName;
    QNetworkAccessManager m_nam;
    QPointer<QNetworkReply> m_stream, m_read;
    QByteArray m_buffer;
    Backoff m_backoff;
    QTimer m_retry, m_silence, m_readDelay;
    bool m_open = false;
    bool m_readAgain = false;
    bool m_firstRead = true;
};
