#include "tvapp.h"

#include <QCoreApplication>
#include <QDir>
#include <QFile>
#include <QJsonDocument>
#include <QJsonObject>
#include <QSaveFile>
#include <QSet>

#include "adcache.h"
#include "announcer.h"
#include "json_id.h"
#include "commands.h"
#include "connection.h"
#include "log.h"
#include "models.h"
#include "scheduler.h"
#include "serverclock.h"
#include "statestore.h"

static QList<ad_ref> ad_refs(const parsed_playlist &p)
{
    QList<ad_ref> out;
    for (const playlist_entry &e : p.items)
        out.append({ e.sha256, e.url });
    return out;
}

tv_app::tv_app(const config_t &config, clip_player *player, QObject *parent)
    : QObject(parent), m_config(config)
{
    m_clock = new server_clock(this);
    m_store = new state_store(this);
    m_conn = new connection(config.events_url(), config.live_url(), config.device_name, this);
    m_announcer = new announcer(player, &m_voice, [this] { return m_clock->now_ms(); }, this);
    m_cache = new ad_cache(config.cache_dir + QStringLiteral("/ads"),
                          [this](const QString &rel) { return m_config.resolve(rel); }, this);
    m_scheduler = new playlist_scheduler(
        [this] { return m_clock->now(); }, [this](const QString &sha) { return m_cache->has(sha); },
        [this](const QString &sha) { return m_cache->path_for(sha); }, this);
    m_calls = new variant_list_model({ QStringLiteral("service_id"), QStringLiteral("letter"), QStringLiteral("service_name"),
                                     QStringLiteral("service_color"), QStringLiteral("number"),
                                     QStringLiteral("counter_number"), QStringLiteral("recall"), QStringLiteral("ticket_id") },
                                   this);
    m_queues = new variant_list_model({ QStringLiteral("service_id"), QStringLiteral("letter"), QStringLiteral("service_name"),
                                      QStringLiteral("service_color"), QStringLiteral("waiting_count"),
                                      QStringLiteral("estimated_wait_min") },
                                    this);

    if (int ms = qEnvironmentVariableIntValue("BQ_MIN_HOLD_MS"); qEnvironmentVariableIsSet("BQ_MIN_HOLD_MS"))
        m_announcer->set_min_hold_ms(ms);

    m_commands = std::make_unique<commands>(commands::handlers{
        [this] {
            m_identify.start();
            emit identifyingChanged();
        },
        [this] { m_conn->reconnect_now(); },
        [this] {
            save_state();
            emit restart_requested();
            QCoreApplication::exit(3); // the screen manager starts us again
        },
        [this] { m_cache->clear(); },
    });

    // ------------------------------------------------ connection → state
    connect(m_conn, &connection::live, this, [this](const QJsonObject &live, qint64 sent_at, qint64 received_at, bool first) {
        m_clock->sync_from_round_trip(QDateTime::fromString(live.value(QLatin1String("server_time")).toString(), Qt::ISODateWithMs),
                                   sent_at, received_at);
        m_store->apply_live(live, !first);
        if (m_conn->is_connected())
            set_online(true);
        if (first)
            save_state();
    });
    connect(m_conn, &connection::disconnected, this, [this] { set_online(false); });
    connect(m_store, &state_store::changed, this, [this] { m_dirty = true; });

    // ------------------------------------------------ state → screen
    connect(m_store, &state_store::callsChanged, this, &tv_app::refresh_rows);
    connect(m_store, &state_store::queuesChanged, this, &tv_app::refresh_rows);
    connect(m_store, &state_store::branchChanged, this, &tv_app::branchChanged);
    connect(m_store, &state_store::settingsChanged, this, [this] {
        m_announcer->set_voice_settings(voice_settings::from_settings(m_store->settings()));
        refresh_rows();
        emit settingsChanged();
    });
    // Queued: a command (reload, restartApp) runs once the /live answer is fully applied.
    connect(m_store, &state_store::display_command, this,
            [this](const QString &cmd, const QVariantMap &args) { m_commands->run(cmd, args); }, Qt::QueuedConnection);

    // ------------------------------------------------ calls → announcements → highlight
    connect(m_store, &state_store::called, m_announcer, &announcer::enqueue);
    connect(m_store, &state_store::day_closed, this, [this] {
        m_announcer->clear();
        m_current_call.clear();
        emit current_callChanged();
        set_highlight(false);
    });
    connect(m_announcer, &announcer::started, this, [this](const call_t &c) {
        m_current_call = c.to_variant();
        emit current_callChanged();
        set_highlight(true);
        m_highlight_timer.start(qBound(3, m_store->setting(QStringLiteral("display.call_highlight_sec")).toInt(), 30) * 1000);
    });
    connect(m_announcer, &announcer::activeChanged, this, [this](bool active) {
        if (!active && !m_highlight_timer.isActive())
            set_highlight(false);
        emit announcingChanged();
    });
    m_highlight_timer.setSingleShot(true);
    connect(&m_highlight_timer, &QTimer::timeout, this, [this] {
        if (!m_announcer->is_active())
            set_highlight(false);
    });

    // ------------------------------------------------ ads
    connect(m_store, &state_store::playlistChanged, this, &tv_app::on_playlist);
    connect(m_cache, &ad_cache::ready, m_scheduler, &playlist_scheduler::on_cache_ready);
    connect(m_scheduler, &playlist_scheduler::currentChanged, this, &tv_app::adChanged);
    connect(m_scheduler, &playlist_scheduler::switched, this, [this] {
        if (!m_store->has_state())
            return; // never clean the cache before we know the real playlist
        QSet<QString> keep;
        for (const playlist_entry &e : m_scheduler->active().items)
            keep.insert(e.sha256);
        for (const playlist_entry &e : m_scheduler->pending().items)
            keep.insert(e.sha256);
        m_cache->retain(keep);
    });

    // ------------------------------------------------ misc timers
    m_identify.setSingleShot(true);
    m_identify.setInterval(10000);
    connect(&m_identify, &QTimer::timeout, this, &tv_app::identifyingChanged);
    m_save_timer.setInterval(30000);
    connect(&m_save_timer, &QTimer::timeout, this, [this] {
        if (m_dirty)
            save_state();
    });
}

tv_app::~tv_app() = default;

void tv_app::start()
{
    qCInfo(lc_app).noquote() << "bq-tv" << BQTV_VERSION << "display key" << m_config.display_key;
    m_voice.load(m_config.voice_dir);
    m_announcer->set_voice_settings(voice_settings::from_settings(m_store->settings()));
    load_state();
    m_save_timer.start();
    m_conn->start();
}

void tv_app::on_playlist()
{
    m_scheduler->set_playlist(m_store->playlist());
    QList<ad_ref> refs = ad_refs(m_scheduler->active());
    refs += ad_refs(m_scheduler->pending());
    m_cache->want(refs);
}

void tv_app::refresh_rows()
{
    m_calls->set_rows(rows::calls(*m_store));
    m_queues->set_rows(rows::queues(*m_store));
    // Outside an announcement the big card shows the latest call, not highlighted.
    if (!m_highlight && !m_announcer->is_active()) {
        const QList<call_t> recent = m_store->recent_calls();
        const QVariantMap latest = recent.isEmpty() ? QVariantMap() : recent.first().to_variant();
        if (latest != m_current_call) {
            m_current_call = latest;
            emit current_callChanged();
        }
    }
}

void tv_app::set_online(bool on)
{
    if (m_online == on)
        return;
    m_online = on;
    if (on)
        qCInfo(lc_net).noquote() << "online, layout=" + m_store->setting(QStringLiteral("display.layout")).toString();
    emit onlineChanged();
}

void tv_app::set_highlight(bool on)
{
    if (m_highlight == on)
        return;
    m_highlight = on;
    emit highlightChanged();
}

bool tv_app::has_state() const { return m_store->has_state(); }
QVariantMap tv_app::settings() const { return m_store->settings(); }
QVariantMap tv_app::branch_name() const
{
    return m_store->branch().value(QLatin1String("name")).toObject().toVariantMap();
}
QVariantMap tv_app::display_info() const
{
    const QJsonObject d = m_store->display();
    return { { QStringLiteral("id"), id_text(d, QLatin1String("id")) },
             { QStringLiteral("name"), d.value(QLatin1String("name")).toString() },
             { QStringLiteral("location"), d.value(QLatin1String("location")).toString() },
             { QStringLiteral("key"), m_config.display_key } };
}
QObject *tv_app::calls() const { return m_calls; }
QObject *tv_app::queues() const { return m_queues; }
bool tv_app::announcing() const { return m_announcer->is_active(); }
QVariantMap tv_app::ad() const { return m_scheduler->current(); }
QDateTime tv_app::server_now() const { return m_clock->now(); }

void tv_app::ad_ended(int seq)
{
    if (m_scheduler->current().value(QStringLiteral("seq")).toInt() == seq)
        m_scheduler->advance();
}

QString tv_app::state_path() const
{
    return m_config.data_dir + QStringLiteral("/last-state.json");
}

void tv_app::save_state()
{
    if (!m_store->has_state())
        return;
    QDir().mkpath(m_config.data_dir);
    QSaveFile f(state_path());
    if (!f.open(QIODevice::WriteOnly)) {
        qCWarning(lc_state).noquote() << "cannot save" << f.fileName() << f.errorString();
        return;
    }
    const QJsonObject o{ { QStringLiteral("saved_at"), m_clock->now().toUTC().toString(Qt::ISODateWithMs) },
                         { QStringLiteral("clock_offset_ms"), m_clock->offset_ms() },
                         { QStringLiteral("state"), m_store->to_json() } };
    f.write(QJsonDocument(o).toJson(QJsonDocument::Compact));
    if (f.commit())
        m_dirty = false;
}

void tv_app::load_state()
{
    QFile f(state_path());
    if (!f.open(QIODevice::ReadOnly))
        return;
    const QJsonObject o = QJsonDocument::fromJson(f.readAll()).object();
    if (!m_store->from_json(o.value(QLatin1String("state")).toObject())) {
        qCWarning(lc_state).noquote() << "ignoring unreadable" << f.fileName();
        return;
    }
    // Without NTP, the last known offset is better than the raw local clock.
    m_clock->set_offset_ms(o.value(QLatin1String("clock_offset_ms")).toInteger());
}
