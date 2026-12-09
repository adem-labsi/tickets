// bq-tv: the TV display of the branch hall. Started by bq-screen-manager on
// the HDMI output (BQ_ROLE=tv, BQ_OUTPUT=<output>).
//
//   bq-tv [--config /etc/bank-queue/tv.conf] [--server URL] [--branch ID] [--key KEY]
//
// Diagnostics (also used by the tests):
//   BQ_SCREENSHOT=/tmp/shot.png [BQ_SCREENSHOT_DELAY_MS=3000] [BQ_QUIT_AFTER_SCREENSHOT=1]
//   BQ_AUDIO=null [BQ_CLIP_MS=300]  no sound card: clips only take time
//   BQ_MIN_HOLD_MS=2000             minimum time each call stays highlighted
#include <QCommandLineParser>
#include <QGuiApplication>
#include <QQmlApplicationEngine>
#include <QQmlContext>
#include <QQuickWindow>
#include <QTimer>

#include "announcer.h"
#include "config.h"
#include "log.h"
#include "soundclipplayer.h"
#include "tvapp.h"

int main(int argc, char *argv[])
{
    QGuiApplication app(argc, argv);
    app.setApplicationName(QStringLiteral("bq-tv"));
    app.setApplicationVersion(QStringLiteral(BQTV_VERSION));
    app.setDesktopFileName(QStringLiteral("dz.bankqueue.tv")); // Wayland app_id, see screen-manager.conf

    QCommandLineParser cli;
    cli.setApplicationDescription(QStringLiteral("Bank Queue TV display"));
    cli.addHelpOption();
    cli.addVersionOption();
    const QCommandLineOption config_opt(QStringLiteral("config"), QStringLiteral("Config file"), QStringLiteral("path"),
                                       QStringLiteral("/etc/bank-queue/tv.conf"));
    const QCommandLineOption server_opt(QStringLiteral("server"), QStringLiteral("Server base URL"), QStringLiteral("url"));
    const QCommandLineOption branch_opt(QStringLiteral("branch"), QStringLiteral("Branch id"), QStringLiteral("id"));
    const QCommandLineOption key_opt(QStringLiteral("key"), QStringLiteral("Display key"), QStringLiteral("key"));
    cli.addOptions({ config_opt, server_opt, branch_opt, key_opt });
    if (!cli.parse(app.arguments())) {
        qCritical().noquote() << cli.errorText();
        return 2;
    }
    if (cli.isSet(QStringLiteral("help")))
        cli.showHelp(0);
    if (cli.isSet(QStringLiteral("version")))
        cli.showVersion();

    const config_t config = config_t::load(cli.value(config_opt),
                                       { cli.value(server_opt), cli.value(branch_opt), cli.value(key_opt) });

    clip_player *player = nullptr;
    sound_clip_player *sound = nullptr;
    if (qgetenv("BQ_AUDIO") == "null") {
        player = new timed_clip_player(qEnvironmentVariableIsSet("BQ_CLIP_MS") ? qEnvironmentVariableIntValue("BQ_CLIP_MS") : 300, &app);
    } else {
        player = sound = new sound_clip_player(&app);
    }

    tv_app tv(config, player);
    tv.start();
    if (sound)
        sound->preload(tv.voice_pack().all_files());

    QQmlApplicationEngine engine;
    engine.rootContext()->setContextProperty(QStringLiteral("tv"), &tv);
    QObject::connect(&engine, &QQmlApplicationEngine::objectCreationFailed, &app, [] { QCoreApplication::exit(1); },
                     Qt::QueuedConnection);
    engine.loadFromModule("BankQueue.Tv", "Main");
    if (engine.rootObjects().isEmpty())
        return 1;

    if (const QByteArray shot = qgetenv("BQ_SCREENSHOT"); !shot.isEmpty()) {
        const int delay = qEnvironmentVariableIntValue("BQ_SCREENSHOT_DELAY_MS") ?: 3000;
        QTimer::singleShot(delay, &app, [&engine, shot] {
            auto *win = qobject_cast<QQuickWindow *>(engine.rootObjects().constFirst());
            if (win && win->grabWindow().save(QString::fromLocal8Bit(shot)))
                qCInfo(lc_app).noquote() << "screenshot saved to" << shot;
            else
                qCWarning(lc_app) << "screenshot failed";
            if (qEnvironmentVariableIsSet("BQ_QUIT_AFTER_SCREENSHOT"))
                QCoreApplication::quit();
        });
    }

    return app.exec();
}
