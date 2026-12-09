#include "supervisor.h"

#include <QLoggingCategory>
#include <QProcessEnvironment>
#include <QTimer>
#include <algorithm>

Q_LOGGING_CATEGORY(lc_sup, "bq.supervisor")

static constexpr int k_base_delay_ms = 1000;
static constexpr int k_max_delay_ms = 30000;
static constexpr int k_healthy_after_ms = 60000; // a run this long resets the backoff

supervisor_t::supervisor_t(QString socket_name, bool show_labels, QObject *parent)
    : QObject(parent), m_socket(std::move(socket_name)), m_show_labels(show_labels)
{
}

supervisor_t::~supervisor_t()
{
    stop_all();
}

void supervisor_t::add_app(const QString &role, const QString &command_line, const QString &app_id)
{
    app_t app;
    app.role = role;
    app.command = QProcess::splitCommand(command_line);
    app.app_id = app_id;
    m_apps.insert(role, app);
}

bool supervisor_t::is_configured(const QString &role) const
{
    auto it = m_apps.constFind(role);
    return it != m_apps.cend() && !it->command.isEmpty();
}

void supervisor_t::start_all()
{
    for (app_t &app : m_apps) {
        if (app.command.isEmpty())
            qCInfo(lc_sup).noquote() << app.role << ": no command configured, not started";
        else
            start(app);
    }
}

void supervisor_t::start(app_t &app)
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
    if (const QString output = m_output_for ? m_output_for(app.role) : QString(); !output.isEmpty())
        env.insert(QStringLiteral("BQ_OUTPUT"), output);
    env.remove(QStringLiteral("DISPLAY")); // no X server behind us
    p->setProcessEnvironment(env);
    p->setProcessChannelMode(QProcess::ForwardedChannels); // children log to the same journal

    const QString role = app.role;
    connect(p, &QProcess::finished, this, [this, role](int code, QProcess::ExitStatus status) {
        app_t &a = m_apps[role];
        qCWarning(lc_sup).noquote() << role << (status == QProcess::CrashExit ? "crashed" : "exited")
                                   << "with code" << code << "after" << a.uptime.elapsed() / 1000 << "s";
        schedule_restart(a);
    });
    connect(p, &QProcess::errorOccurred, this, [this, role](QProcess::ProcessError err) {
        if (err != QProcess::FailedToStart)
            return; // other errors are followed by finished()
        app_t &a = m_apps[role];
        qCWarning(lc_sup).noquote() << role << "failed to start:" << a.process->errorString();
        schedule_restart(a);
    });

    app.uptime.start();
    p->start(app.command.first(), app.command.mid(1));
    qCInfo(lc_sup).noquote() << app.role << "started:" << app.command.join(QLatin1Char(' '));
}

void supervisor_t::schedule_restart(app_t &app)
{
    if (app.process) {
        app.process->deleteLater();
        app.process = nullptr;
    }
    if (m_stopping)
        return;
    if (app.uptime.isValid() && app.uptime.elapsed() > k_healthy_after_ms)
        app.failures = 0;
    app.failures++;
    const int delay = std::min(k_max_delay_ms, k_base_delay_ms << std::min(app.failures - 1, 5));
    qCInfo(lc_sup).noquote() << app.role << "restarting in" << delay << "ms";
    const QString role = app.role;
    QTimer::singleShot(delay, this, [this, role] {
        app_t &a = m_apps[role];
        if (!a.process)
            start(a);
    });
}

void supervisor_t::stop_all()
{
    m_stopping = true;
    for (app_t &app : m_apps) {
        if (!app.process)
            continue;
        app.process->disconnect(this);
        app.process->terminate();
        if (!app.process->waitForFinished(3000))
            app.process->kill();
        app.process->waitForFinished(1000);
    }
}

QString supervisor_t::role_for_client(qint64 pid, const QString &app_id) const
{
    for (const app_t &app : m_apps)
        if (app.process && app.process->processId() == pid)
            return app.role;
    if (!app_id.isEmpty())
        for (const app_t &app : m_apps)
            if (app.app_id == app_id)
                return app.role;
    return QString();
}
