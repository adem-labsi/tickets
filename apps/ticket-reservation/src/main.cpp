#include <QApplication>

#include "config.h"
#include "main_window.h"

int main(int argc, char *argv[])
{
    QApplication app(argc, argv);
    QApplication::setApplicationName(QStringLiteral("ticket-reservation"));

    main_window window(kiosk_config::load());
    window.start();

    return app.exec();
}
