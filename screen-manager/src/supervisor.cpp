#include "supervisor.h"

#include <QLoggingCategory>
#include <QProcessEnvironment>
#include <QTimer>
#include <algorithm>

Q_LOGGING_CATEGORY(lcSup, "bq.supervisor")

static constexpr int kBaseDelayMs = 1000;
static constexpr int kMaxDelayMs = 30000;
static constexpr int kHealthyAfterMs = 60000; // a run this long resets the backoff

Supervisor::Supervisor(QString socketName, bool showLabels, QObject *parent)
    : QObject(parent), m_socket(std::move(socketName)), m_showLabels(showLabels)
{
}

Supervisor::~Supervisor()
{
    stopAll();
}

void Supervisor::addApp(const QString &role, const QString &commandLine, const QString &appId)
{
    App app;
    app.role = role;
    app.command = QProcess::splitCommand(commandLine);
    app.appId = appId;
    m_apps.insert(role, app);
}

bool Supervisor::isConfigured(const QString &role) const
{
    auto it = m_apps.constFind(role);
    return it != m_apps.cend() && !it->command.isEmpty();
}

void Supervisor::startAll()
{
    for (App &app : m_apps) {
        if (app.command.isEmpty())
            qCInfo(lcSup).noquote() << app.role << ": no command configured, not started";
        else
            start(app);
    }
}

void Supervisor::start(App &app)
{
    if (m_stopping)
        return;
    auto *p = new QProcess(this);
    app.process = p;

    QProcessEnvironment env = QProcessEnvironment::systemEnvironment();
    env.insert(QStringLiteral("WAYLAND_DISPLAY"), m_socket);
    env.insert(QStringLiteral("QT_QPA_PLATFORM"), QStringLiteral("wayland"));
    env.insert(QStringLiteral("QT_WAYLAND_SHELL_INTEGRATION"), QStringLiteral("xdg-shell"));
    env.insert(QStringLiteral("BQ_ROLE"), app.role);
    if (const QString output = m_outputFor ? m_outputFor(app.role) : QString(); !output.isEmpty())
        env.insert(QStringLiteral("BQ_OUTPUT"), output);
    env.remove(QStringLiteral("DISPLAY")); // no X server behind us
    p->setProcessEnvironment(env);
    p->setProcessChannelMode(QProcess::ForwardedChannels); // children log to the same journal

    const QString role = app.role;
    connect(p, &QProcess::finished, this, [this, role](int code, QProcess::ExitStatus status) {
        App &a = m_apps[role];
        qCWarning(lcSup).noquote() << role << (status == QProcess::CrashExit ? "crashed" : "exited")
                                   << "with code" << code << "after" << a.uptime.elapsed() / 1000 << "s";
        scheduleRestart(a);
    });
    connect(p, &QProcess::errorOccurred, this, [this, role](QProcess::ProcessError err) {
        if (err != QProcess::FailedToStart)
            return; // other errors are followed by finished()
        App &a = m_apps[role];
        qCWarning(lcSup).noquote() << role << "failed to start:" << a.process->errorString();
        scheduleRestart(a);
    });

    app.uptime.start();
    p->start(app.command.first(), app.command.mid(1));
    qCInfo(lcSup).noquote() << app.role << "started:" << app.command.join(QLatin1Char(' '));
}

void Supervisor::scheduleRestart(App &app)
{
    if (app.process) {
        app.process->deleteLater();
        app.process = nullptr;
    }
    if (m_stopping)
        return;
    if (app.uptime.isValid() && app.uptime.elapsed() > kHealthyAfterMs)
        app.failures = 0;
    app.failures++;
    const int delay = std::min(kMaxDelayMs, kBaseDelayMs << std::min(app.failures - 1, 5));
    qCInfo(lcSup).noquote() << app.role << "restarting in" << delay << "ms";
    const QString role = app.role;
    QTimer::singleShot(delay, this, [this, role] {
        App &a = m_apps[role];
        if (!a.process)
            start(a);
    });
}

void Supervisor::stopAll()
{
    m_stopping = true;
    for (App &app : m_apps) {
        if (!app.process)
            continue;
        app.process->disconnect(this);
        app.process->terminate();
        if (!app.process->waitForFinished(3000))
            app.process->kill();
        app.process->waitForFinished(1000);
    }
}

QString Supervisor::roleForClient(qint64 pid, const QString &appId) const
{
    for (const App &app : m_apps)
        if (app.process && app.process->processId() == pid)
            return app.role;
    if (!appId.isEmpty())
        for (const App &app : m_apps)
            if (app.appId == appId)
                return app.role;
    return QString();
}
