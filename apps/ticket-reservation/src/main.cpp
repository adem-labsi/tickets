#include <QApplication>

#include "mainwindow.h"

int main(int argc, char *argv[])
{
    QApplication app(argc, argv);
    QApplication::setApplicationName(QStringLiteral("ticket-reservation"));

    MainWindow window;
    window.start();

    return app.exec();
}
