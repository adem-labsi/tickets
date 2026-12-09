// bq-screen-manager: runs inside Cage and shows two apps, one per screen.
//
//   cage -m extend -- bq-screen-manager [--config /etc/bank-queue/screen-manager.conf]
//
// Diagnostics (also used by the tests):
//   BQ_SCREENSHOT=/tmp/shot.png [BQ_SCREENSHOT_DELAY_MS=3000] [BQ_QUIT_AFTER_SCREENSHOT=1]
#include <QCommandLineParser>
#include <QFile>
#include <QGuiApplication>
#include <QLoggingCategory>
#include <QQmlApplicationEngine>
#include <QQmlContext>
#include <QQuickWindow>
#include <QSettings>
#include <QTimer>

#include "screenlayout.h"
#include "supervisor.h"

Q_LOGGING_CATEGORY(lcMain, "bq.main")

int main(int argc, char *argv[])
{
    // We are a Wayland *client* of Cage and a Wayland *server* for our apps:
    // make sure our own children don't inherit Cage's socket by accident.
    QGuiApplication app(argc, argv);
    app.setApplicationName(QStringLiteral("bq-screen-manager"));
    app.setDesktopFileName(QStringLiteral("dz.bankqueue.screenmanager"));

    QCommandLineParser cli;
    cli.addHelpOption();
    QCommandLineOption configOpt(QStringLiteral("config"), QStringLiteral("Config file"), QStringLiteral("path"),
                                 QStringLiteral("/etc/bank-queue/screen-manager.conf"));
    cli.addOption(configOpt);
    cli.process(app);

    const QString configPath = cli.value(configOpt);
    if (!QFile::exists(configPath))
        qCWarning(lcMain).noquote() << "config" << configPath << "not found, using defaults";
    QSettings conf(configPath, QSettings::IniFormat);

    const QString socket = conf.value(QStringLiteral("screens/socket"), QStringLiteral("bank-queue-0")).toString();
    auto *layout = new ScreenLayout(conf.value(QStringLiteral("screens/kioskOutput"), QStringLiteral("auto")).toString(),
                                    conf.value(QStringLiteral("screens/tvOutput"), QStringLiteral("auto")).toString(), &app);
    auto *supervisor = new Supervisor(socket, conf.value(QStringLiteral("screens/showLabels"), true).toBool(), &app);
    for (const QString &role : { QStringLiteral("kiosk"), QStringLiteral("tv") })
        supervisor->addApp(role, conf.value(role + QStringLiteral("/command")).toString(),
                           conf.value(role + QStringLiteral("/appId")).toString());

    supervisor->setOutputResolver([layout](const QString &role) {
        return role == QLatin1String("tv") ? layout->tvOutput() : layout->kioskOutput();
    });

    QQmlApplicationEngine engine;
    engine.rootContext()->setContextProperty(QStringLiteral("screenLayout"), layout);
    engine.rootContext()->setContextProperty(QStringLiteral("supervisor"), supervisor);
    QObject::connect(&engine, &QQmlApplicationEngine::objectCreationFailed, &app, [] { QCoreApplication::exit(1); },
                     Qt::QueuedConnection);
    engine.load(QUrl(QStringLiteral("qrc:/Main.qml")));
    if (engine.rootObjects().isEmpty())
        return 1;

    // The compositor socket exists once the QML compositor is created.
    qCInfo(lcMain).noquote() << "compositor socket:" << socket;
    supervisor->startAll();
    QObject::connect(&app, &QCoreApplication::aboutToQuit, supervisor, &Supervisor::stopAll);

    if (const QByteArray shot = qgetenv("BQ_SCREENSHOT"); !shot.isEmpty()) {
        const int delay = qEnvironmentVariableIntValue("BQ_SCREENSHOT_DELAY_MS") ?: 3000;
        QTimer::singleShot(delay, &app, [&engine, shot] {
            QQuickWindow *win = nullptr;
            for (QObject *o : engine.rootObjects())
                if ((win = o->findChild<QQuickWindow *>())) break;
            if (win && win->grabWindow().save(QString::fromLocal8Bit(shot)))
                qCInfo(lcMain).noquote() << "screenshot saved to" << shot;
            else
                qCWarning(lcMain) << "screenshot failed";
            if (qEnvironmentVariableIsSet("BQ_QUIT_AFTER_SCREENSHOT"))
                QCoreApplication::quit();
        });
    }

    return app.exec();
}
