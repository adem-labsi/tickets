#include "mainwindow.h"

#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QGuiApplication>
#include <QScreen>
#include <QStackedLayout>
#include <QStandardPaths>
#include <QWindow>

#include "reservationpage.h"
#include "setupwizard.h"
#include "ticketprinter.h"

MainWindow::MainWindow(QWidget *parent)
    : QWidget(parent)
    , m_stack(new QStackedLayout(this))
    , m_printer(new TicketPrinter(this))
{
    // Follow the primary screen if it changes (e.g. main monitor replugged).
    connect(qApp, &QGuiApplication::primaryScreenChanged, this, &MainWindow::placeOnPrimaryScreen);
}

void MainWindow::start()
{
    if (QFile::exists(wizardDoneFlagPath()))
        showReservation();
    else
        showWizard();

    placeOnPrimaryScreen();
}

QString MainWindow::wizardDoneFlagPath()
{
    // e.g. /home/kiosk/.local/share/ticket-reservation/wizard-done
    return QStandardPaths::writableLocation(QStandardPaths::AppDataLocation)
           + QStringLiteral("/wizard-done");
}

void MainWindow::showWizard()
{
    auto *wizard = new SetupWizard(m_printer, this);
    m_stack->addWidget(wizard);
    m_stack->setCurrentWidget(wizard);

    connect(wizard, &SetupWizard::finished, this, [this, wizard] {
        // Remember that the wizard ran; it never shows again.
        const QString flag = wizardDoneFlagPath();
        QDir().mkpath(QFileInfo(flag).absolutePath());
        QFile file(flag);
        if (file.open(QIODevice::WriteOnly))
            file.close();

        showReservation();
        // Remove the wizard completely: no way to go back.
        m_stack->removeWidget(wizard);
        wizard->deleteLater();
    });
}

void MainWindow::showReservation()
{
    auto *page = new ReservationPage(m_printer, this);
    m_stack->addWidget(page);
    m_stack->setCurrentWidget(page);
}

void MainWindow::placeOnPrimaryScreen()
{
    QScreen *primary = QGuiApplication::primaryScreen();
    if (!primary)
        return;

    if (!windowHandle())
        create();
    windowHandle()->setScreen(primary);
    setGeometry(primary->geometry());
    showFullScreen();
}
