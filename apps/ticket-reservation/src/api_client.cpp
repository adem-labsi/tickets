#include "api_client.h"

#include <QJsonArray>
#include <QJsonDocument>
#include <QNetworkAccessManager>
#include <QNetworkReply>
#include <QNetworkRequest>
#include <QUrl>

namespace {
constexpr int k_read_delay_ms = 100;      // wait for the rest of a burst of events
constexpr int k_silence_ms = 45000;       // keep-alive comes every 25 s
constexpr int k_max_backoff_ms = 30000;
constexpr int k_status_interval_ms = 60000;
constexpr int k_request_timeout_ms = 10000;
}

api_client::api_client(const QString &server, int branch_id, QObject *parent)
    : QObject(parent)
    , m_server(server)
    , m_branch_id(branch_id)
    , m_net(new QNetworkAccessManager(this))
{
    m_read_soon.setSingleShot(true);
    m_read_soon.setInterval(k_read_delay_ms);
    connect(&m_read_soon, &QTimer::timeout, this, &api_client::read_live);

    m_silence.setSingleShot(true);
    m_silence.setInterval(k_silence_ms);
    connect(&m_silence, &QTimer::timeout, this, [this] {
        if (m_events)
            m_events->abort(); // finished() reconnects
    });

    m_reconnect.setSingleShot(true);
    connect(&m_reconnect, &QTimer::timeout, this, &api_client::connect_events);

    m_status_timer.setInterval(k_status_interval_ms);
    connect(&m_status_timer, &QTimer::timeout, this, &api_client::read_status);
}

void api_client::start()
{
    m_status_timer.start();
    if (m_branch_id == 0)
        find_branch();
    else
        connect_events();
}

QNetworkReply *api_client::get(const QString &path)
{
    QNetworkRequest req(QUrl(m_server + path));
    req.setTransferTimeout(k_request_timeout_ms);
    return m_net->get(req);
}

void api_client::find_branch()
{
    QNetworkReply *reply = get(QStringLiteral("/branches"));
    connect(reply, &QNetworkReply::finished, this, [this, reply] {
        reply->deleteLater();
        const QJsonArray items = QJsonDocument::fromJson(reply->readAll()).object().value(QLatin1String("items")).toArray();
        if (reply->error() != QNetworkReply::NoError || items.isEmpty()) {
            set_online(false);
            schedule_reconnect();
            return;
        }
        // Several branches on the server: the first one, unless kiosk.conf names one.
        m_branch_id = items.first().toObject().value(QLatin1String("id")).toInt();
        connect_events();
    });
}

void api_client::connect_events()
{
    if (m_branch_id == 0) {
        find_branch();
        return;
    }
    QNetworkRequest req(QUrl(m_server + QStringLiteral("/events")));
    req.setRawHeader("Accept", "text/event-stream");
    m_events = m_net->get(req);
    m_events_buffer.clear();
    m_silence.start();

    connect(m_events, &QNetworkReply::metaDataChanged, this, [this] {
        if (m_events->attribute(QNetworkRequest::HttpStatusCodeAttribute).toInt() == 200) {
            m_backoff_ms = 1000;
            read_live(); // a (re)connect reads everything again
            read_status();
        }
    });
    connect(m_events, &QNetworkReply::readyRead, this, [this] {
        m_silence.start();
        m_events_buffer += m_events->readAll();
        qsizetype end;
        while ((end = m_events_buffer.indexOf("\n\n")) >= 0) {
            const QByteArray block = m_events_buffer.left(end);
            m_events_buffer.remove(0, end + 2);
            if (block.startsWith("event:"))
                m_read_soon.start(); // any table: the kiosk reads /live again
        }
    });
    connect(m_events, &QNetworkReply::finished, this, [this] {
        m_events->deleteLater();
        m_events = nullptr;
        m_silence.stop();
        set_online(false);
        schedule_reconnect();
    });
}

void api_client::schedule_reconnect()
{
    m_reconnect.start(m_backoff_ms);
    m_backoff_ms = qMin(m_backoff_ms * 2, k_max_backoff_ms);
}

void api_client::read_live()
{
    QNetworkReply *reply = get(QStringLiteral("/live?client=kiosk&branch_id=%1").arg(m_branch_id));
    connect(reply, &QNetworkReply::finished, this, [this, reply] {
        reply->deleteLater();
        const QJsonDocument doc = QJsonDocument::fromJson(reply->readAll());
        if (reply->error() != QNetworkReply::NoError || !doc.isObject()) {
            set_online(false);
            return;
        }
        m_live = doc.object();
        set_online(true);
        emit live_changed();
    });
}

void api_client::read_status()
{
    if (m_branch_id == 0)
        return;
    QNetworkReply *reply = get(QStringLiteral("/branches/%1/status").arg(m_branch_id));
    connect(reply, &QNetworkReply::finished, this, [this, reply] {
        reply->deleteLater();
        const QJsonDocument doc = QJsonDocument::fromJson(reply->readAll());
        if (reply->error() == QNetworkReply::NoError && doc.isObject()) {
            m_status = doc.object();
            emit status_changed();
        }
    });
}

void api_client::set_online(bool online)
{
    if (online == m_online)
        return;
    m_online = online;
    emit online_changed(online);
}

void api_client::issue_ticket(int service_id, int priority_category_id, const QString &lang,
                              std::function<void(const issue_result &)> done)
{
    QJsonObject body{{QStringLiteral("branch_id"), m_branch_id}, {QStringLiteral("service_id"), service_id},
                     {QStringLiteral("lang"), lang}};
    if (priority_category_id > 0)
        body.insert(QStringLiteral("priority_category_id"), priority_category_id);
    QNetworkRequest req(QUrl(m_server + QStringLiteral("/tickets")));
    req.setHeader(QNetworkRequest::ContentTypeHeader, QStringLiteral("application/json"));
    req.setTransferTimeout(k_request_timeout_ms);
    QNetworkReply *reply = m_net->post(req, QJsonDocument(body).toJson(QJsonDocument::Compact));
    connect(reply, &QNetworkReply::finished, this, [reply, done] {
        reply->deleteLater();
        const int http = reply->attribute(QNetworkRequest::HttpStatusCodeAttribute).toInt();
        const QJsonObject o = QJsonDocument::fromJson(reply->readAll()).object();
        issue_result r;
        if (http == 201) {
            r.ok = true;
            r.ticket = o;
        } else if (http == 0) {
            r.error_code = QStringLiteral("offline");
        } else {
            const QJsonObject err = o.value(QLatin1String("error")).toObject();
            r.error_code = err.value(QLatin1String("code")).toString(QStringLiteral("unknown"));
            r.error_details = err.value(QLatin1String("details")).toObject();
        }
        done(r);
    });
}

void api_client::fetch_asset(int asset_id, std::function<void(const QByteArray &)> done)
{
    QString sha;
    const QJsonArray assets = m_live.value(QLatin1String("assets")).toArray();
    for (const QJsonValue &a : assets)
        if (a.toObject().value(QLatin1String("id")).toInt() == asset_id)
            sha = a.toObject().value(QLatin1String("sha256")).toString();
    if (sha.isEmpty()) {
        done({});
        return;
    }
    if (m_asset_cache.contains(sha)) {
        done(m_asset_cache.value(sha));
        return;
    }
    QNetworkReply *reply = get(QStringLiteral("/assets/%1/file").arg(asset_id));
    connect(reply, &QNetworkReply::finished, this, [this, reply, sha, done] {
        reply->deleteLater();
        const QByteArray bytes = reply->error() == QNetworkReply::NoError ? reply->readAll() : QByteArray();
        if (!bytes.isEmpty())
            m_asset_cache.insert(sha, bytes);
        done(bytes);
    });
}
