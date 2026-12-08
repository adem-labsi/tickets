#pragma once

#include <QElapsedTimer>
#include <QHash>
#include <QObject>
#include <QProcess>
#include <QString>
#include <QStringList>

// Starts the kiosk and TV apps as Wayland clients of our compositor socket,
// restarts them when they exit (with backoff), and tells QML which app a new
// window belongs to.
class Supervisor : public QObject
{
    Q_OBJECT
    Q_PROPERTY(QString socketName READ socketName CONSTANT)
    Q_PROPERTY(bool showLabels READ showLabels CONSTANT)

public:
    struct App {
        QString role;
        QStringList command;
        QString appId;
        QProcess *process = nullptr;
        QElapsedTimer uptime;
        int failures = 0;
    };

    Supervisor(QString socketName, bool showLabels, QObject *parent = nullptr);
    ~Supervisor() override;

    void addApp(const QString &role, const QString &commandLine, const QString &appId);
    void startAll();
    void stopAll();

    QString socketName() const { return m_socket; }
    bool showLabels() const { return m_showLabels; }

    // "kiosk", "tv" or "" (unknown client: not shown)
    Q_INVOKABLE QString roleForClient(qint64 pid, const QString &appId) const;
    Q_INVOKABLE bool isConfigured(const QString &role) const;

private:
    void start(App &app);
    void scheduleRestart(App &app);

    QString m_socket;
    bool m_showLabels;
    QHash<QString, App> m_apps;
    bool m_stopping = false;
};
