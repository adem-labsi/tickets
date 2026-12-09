#pragma once
// Link to the branch server as a display (contracts/README.md §2, §7):
// - GET /events?monitor=<display_key>, Server-Sent Events naming the table that changed; the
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

class connection : public QObject
{
    Q_OBJECT
public:
    connection(const QUrl &events_url, const QUrl &live_url, const QString &device_name, QObject *parent = nullptr);

    void start();
    void reconnect_now(); // display command "reload"
    void read_live();     // read /live now (or once the read in progress ends)
    bool is_connected() const { return m_open; }

    // Tests and tuning
    void set_timings(int silence_ms, int read_delay_ms) { m_silence.setInterval(silence_ms); m_read_delay.setInterval(read_delay_ms); }
    void set_backoff(const backoff &b) { m_backoff = b; }

signals:
    void connected();
    void disconnected(const QString &reason);
    void event(const QString &name);
    // A /live answer. first: the first read since the stream (re)opened.
    void live(const QJsonObject &live, qint64 sent_at_ms, qint64 received_at_ms, bool first);

private:
    void open();
    QNetworkRequest request(const QUrl &url) const;
    void on_stream_data();
    void lost(const QString &reason);

    QUrl m_events_url, m_live_url;
    QString m_device_name;
    QNetworkAccessManager m_nam;
    QPointer<QNetworkReply> m_stream, m_read;
    QByteArray m_buffer;
    backoff m_backoff;
    QTimer m_retry, m_silence, m_read_delay;
    bool m_open = false;
    bool m_read_again = false;
    bool m_first_read = true;
};
