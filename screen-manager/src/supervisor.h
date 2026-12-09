#pragma once

#include <QElapsedTimer>
#include <QHash>
#include <QObject>
#include <QProcess>
#include <QString>
#include <QStringList>
#include <functional>

// Starts the kiosk and TV apps as Wayland clients of our compositor socket,
// restarts them when they exit (with backoff), and tells QML which app a new
// window belongs to.
class supervisor_t : public QObject
{
    Q_OBJECT
    Q_PROPERTY(QString socket_name READ socket_name CONSTANT)
    Q_PROPERTY(bool show_labels READ show_labels CONSTANT)

public:
    struct app_t {
        QString role;
        QStringList command;
        QString app_id;
        QProcess *process = nullptr;
        QElapsedTimer uptime;
        int failures = 0;
    };

    supervisor_t(QString socket_name, bool show_labels, QObject *parent = nullptr);
    ~supervisor_t() override;

    void add_app(const QString &role, const QString &command_line, const QString &app_id);
    // Output name for a role (e.g. "HDMI-A-1"), passed to the app as BQ_OUTPUT.
    void set_output_resolver(std::function<QString(const QString &role)> f) { m_output_for = std::move(f); }
    void start_all();
    void stop_all();

    QString socket_name() const { return m_socket; }
    bool show_labels() const { return m_show_labels; }

    // "kiosk", "tv" or "" (unknown client: not shown)
    Q_INVOKABLE QString role_for_client(qint64 pid, const QString &app_id) const;
    Q_INVOKABLE bool is_configured(const QString &role) const;

private:
    void start(app_t &app);
    void schedule_restart(app_t &app);

    QString m_socket;
    bool m_show_labels;
    QHash<QString, app_t> m_apps;
    bool m_stopping = false;
    std::function<QString(const QString &role)> m_output_for;
};
