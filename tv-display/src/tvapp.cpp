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
#include "commands.h"
#include "connection.h"
#include "log.h"
#include "models.h"
#include "scheduler.h"
#include "serverclock.h"
#include "statestore.h"

static QList<AdRef> adRefs(const ParsedPlaylist &p)
{
    QList<AdRef> out;
    for (const PlaylistEntry &e : p.items)
        out.append({ e.sha256, e.url });
    return out;
}

TvApp::TvApp(const Config &config, ClipPlayer *player, QObject *parent)
    : QObject(parent), m_config(config)
{
    m_clock = new ServerClock(this);
    m_store = new StateStore(this);
    m_conn = new Connection(config.eventsUrl(), config.liveUrl(), config.deviceName, this);
    m_announcer = new Announcer(player, &m_voice, [this] { return m_clock->nowMs(); }, this);
    m_cache = new AdCache(config.cacheDir + QStringLiteral("/ads"),
                          [this](const QString &rel) { return m_config.resolve(rel); }, this);
    m_scheduler = new PlaylistScheduler(
        [this] { return m_clock->now(); }, [this](const QString &sha) { return m_cache->has(sha); },
        [this](const QString &sha) { return m_cache->pathFor(sha); }, this);
    m_calls = new VariantListModel({ QStringLiteral("serviceId"), QStringLiteral("letter"), QStringLiteral("serviceName"),
                                     QStringLiteral("serviceColor"), QStringLiteral("number"),
                                     QStringLiteral("counterNumber"), QStringLiteral("recall"), QStringLiteral("ticketId") },
                                   this);
    m_queues = new VariantListModel({ QStringLiteral("serviceId"), QStringLiteral("letter"), QStringLiteral("serviceName"),
                                      QStringLiteral("serviceColor"), QStringLiteral("waitingCount"),
                                      QStringLiteral("estimatedWaitMin") },
                                    this);

    if (int ms = qEnvironmentVariableIntValue("BQ_MIN_HOLD_MS"); qEnvironmentVariableIsSet("BQ_MIN_HOLD_MS"))
        m_announcer->setMinHoldMs(ms);

    m_commands = std::make_unique<Commands>(Commands::Handlers{
        [this] {
            m_identify.start();
            emit identifyingChanged();
        },
        [this] { m_conn->reconnectNow(); },
        [this] {
            saveState();
            emit restartRequested();
            QCoreApplication::exit(3); // the screen manager starts us again
        },
        [this] { m_cache->clear(); },
    });

    // ------------------------------------------------ connection → state
    connect(m_conn, &Connection::live, this, [this](const QJsonObject &live, qint64 sentAt, qint64 receivedAt, bool first) {
        m_clock->syncFromRoundTrip(QDateTime::fromString(live.value(QLatin1String("serverTime")).toString(), Qt::ISODateWithMs),
                                   sentAt, receivedAt);
        m_store->applyLive(live, !first);
        if (m_conn->isConnected())
            setOnline(true);
        if (first)
            saveState();
    });
    connect(m_conn, &Connection::disconnected, this, [this] { setOnline(false); });
    connect(m_store, &StateStore::changed, this, [this] { m_dirty = true; });

    // ------------------------------------------------ state → screen
    connect(m_store, &StateStore::callsChanged, this, &TvApp::refreshRows);
    connect(m_store, &StateStore::queuesChanged, this, &TvApp::refreshRows);
    connect(m_store, &StateStore::branchChanged, this, &TvApp::branchChanged);
    connect(m_store, &StateStore::settingsChanged, this, [this] {
        m_announcer->setVoiceSettings(VoiceSettings::fromSettings(m_store->settings()));
        refreshRows();
        emit settingsChanged();
    });
    // Queued: a command (reload, restartApp) runs once the /live answer is fully applied.
    connect(m_store, &StateStore::displayCommand, this,
            [this](const QString &cmd, const QVariantMap &args) { m_commands->run(cmd, args); }, Qt::QueuedConnection);

    // ------------------------------------------------ calls → announcements → highlight
    connect(m_store, &StateStore::called, m_announcer, &Announcer::enqueue);
    connect(m_store, &StateStore::dayClosed, this, [this] {
        m_announcer->clear();
        m_currentCall.clear();
        emit currentCallChanged();
        setHighlight(false);
    });
    connect(m_announcer, &Announcer::started, this, [this](const Call &c) {
        m_currentCall = c.toVariant();
        emit currentCallChanged();
        setHighlight(true);
        m_highlightTimer.start(qBound(3, m_store->setting(QStringLiteral("display.callHighlightSec")).toInt(), 30) * 1000);
    });
    connect(m_announcer, &Announcer::activeChanged, this, [this](bool active) {
        if (!active && !m_highlightTimer.isActive())
            setHighlight(false);
        emit announcingChanged();
    });
    m_highlightTimer.setSingleShot(true);
    connect(&m_highlightTimer, &QTimer::timeout, this, [this] {
        if (!m_announcer->isActive())
            setHighlight(false);
    });

    // ------------------------------------------------ ads
    connect(m_store, &StateStore::playlistChanged, this, &TvApp::onPlaylist);
    connect(m_cache, &AdCache::ready, m_scheduler, &PlaylistScheduler::onCacheReady);
    connect(m_scheduler, &PlaylistScheduler::currentChanged, this, &TvApp::adChanged);
    connect(m_scheduler, &PlaylistScheduler::switched, this, [this] {
        if (!m_store->hasState())
            return; // never clean the cache before we know the real playlist
        QSet<QString> keep;
        for (const PlaylistEntry &e : m_scheduler->active().items)
            keep.insert(e.sha256);
        for (const PlaylistEntry &e : m_scheduler->pending().items)
            keep.insert(e.sha256);
        m_cache->retain(keep);
    });

    // ------------------------------------------------ misc timers
    m_identify.setSingleShot(true);
    m_identify.setInterval(10000);
    connect(&m_identify, &QTimer::timeout, this, &TvApp::identifyingChanged);
    m_saveTimer.setInterval(30000);
    connect(&m_saveTimer, &QTimer::timeout, this, [this] {
        if (m_dirty)
            saveState();
    });
}

TvApp::~TvApp() = default;

void TvApp::start()
{
    qCInfo(lcApp).noquote() << "bq-tv" << BQTV_VERSION << "display key" << m_config.displayKey;
    m_voice.load(m_config.voiceDir);
    m_announcer->setVoiceSettings(VoiceSettings::fromSettings(m_store->settings()));
    loadState();
    m_saveTimer.start();
    m_conn->start();
}

void TvApp::onPlaylist()
{
    m_scheduler->setPlaylist(m_store->playlist());
    QList<AdRef> refs = adRefs(m_scheduler->active());
    refs += adRefs(m_scheduler->pending());
    m_cache->want(refs);
}

void TvApp::refreshRows()
{
    m_calls->setRows(Rows::calls(*m_store));
    m_queues->setRows(Rows::queues(*m_store));
    // Outside an announcement the big card shows the latest call, not highlighted.
    if (!m_highlight && !m_announcer->isActive()) {
        const QList<Call> recent = m_store->recentCalls();
        const QVariantMap latest = recent.isEmpty() ? QVariantMap() : recent.first().toVariant();
        if (latest != m_currentCall) {
            m_currentCall = latest;
            emit currentCallChanged();
        }
    }
}

void TvApp::setOnline(bool on)
{
    if (m_online == on)
        return;
    m_online = on;
    if (on)
        qCInfo(lcNet).noquote() << "online, layout=" + m_store->setting(QStringLiteral("display.layout")).toString();
    emit onlineChanged();
}

void TvApp::setHighlight(bool on)
{
    if (m_highlight == on)
        return;
    m_highlight = on;
    emit highlightChanged();
}

bool TvApp::hasState() const { return m_store->hasState(); }
QVariantMap TvApp::settings() const { return m_store->settings(); }
QVariantMap TvApp::branchName() const
{
    return m_store->branch().value(QLatin1String("name")).toObject().toVariantMap();
}
QVariantMap TvApp::displayInfo() const
{
    const QJsonObject d = m_store->display();
    return { { QStringLiteral("id"), d.value(QLatin1String("id")).toString() },
             { QStringLiteral("name"), d.value(QLatin1String("name")).toString() },
             { QStringLiteral("location"), d.value(QLatin1String("location")).toString() },
             { QStringLiteral("key"), m_config.displayKey } };
}
QObject *TvApp::calls() const { return m_calls; }
QObject *TvApp::queues() const { return m_queues; }
bool TvApp::announcing() const { return m_announcer->isActive(); }
QVariantMap TvApp::ad() const { return m_scheduler->current(); }
QDateTime TvApp::serverNow() const { return m_clock->now(); }

void TvApp::adEnded(int seq)
{
    if (m_scheduler->current().value(QStringLiteral("seq")).toInt() == seq)
        m_scheduler->advance();
}

QString TvApp::statePath() const
{
    return m_config.dataDir + QStringLiteral("/last-state.json");
}

void TvApp::saveState()
{
    if (!m_store->hasState())
        return;
    QDir().mkpath(m_config.dataDir);
    QSaveFile f(statePath());
    if (!f.open(QIODevice::WriteOnly)) {
        qCWarning(lcState).noquote() << "cannot save" << f.fileName() << f.errorString();
        return;
    }
    const QJsonObject o{ { QStringLiteral("savedAt"), m_clock->now().toUTC().toString(Qt::ISODateWithMs) },
                         { QStringLiteral("clockOffsetMs"), m_clock->offsetMs() },
                         { QStringLiteral("state"), m_store->toJson() } };
    f.write(QJsonDocument(o).toJson(QJsonDocument::Compact));
    if (f.commit())
        m_dirty = false;
}

void TvApp::loadState()
{
    QFile f(statePath());
    if (!f.open(QIODevice::ReadOnly))
        return;
    const QJsonObject o = QJsonDocument::fromJson(f.readAll()).object();
    if (!m_store->fromJson(o.value(QLatin1String("state")).toObject())) {
        qCWarning(lcState).noquote() << "ignoring unreadable" << f.fileName();
        return;
    }
    // Without NTP, the last known offset is better than the raw local clock.
    m_clock->setOffsetMs(o.value(QLatin1String("clockOffsetMs")).toInteger());
}
