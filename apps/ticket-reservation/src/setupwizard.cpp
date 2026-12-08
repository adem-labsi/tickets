#include "setupwizard.h"

#include <QFormLayout>
#include <QGroupBox>
#include <QGuiApplication>
#include <QHostAddress>
#include <QLabel>
#include <QNetworkInterface>
#include <QPushButton>
#include <QScreen>
#include <QTcpSocket>
#include <QTimer>
#include <QVBoxLayout>

#include "config.h"
#include "ticketprinter.h"

SetupWizard::SetupWizard(TicketPrinter *printer, QWidget *parent)
    : QWidget(parent)
    , m_printer(printer)
    , m_ipLabel(new QLabel)
    , m_printerLabel(new QLabel)
    , m_screensLabel(new QLabel)
{
    auto *title = new QLabel(tr("Setup"));
    QFont titleFont = title->font();
    titleFont.setPointSize(titleFont.pointSize() * 2);
    titleFont.setBold(true);
    title->setFont(titleFont);

    // IP address
    auto *ipBox = new QGroupBox(tr("IP address"));
    (new QVBoxLayout(ipBox))->addWidget(m_ipLabel);

    // Apps and ports
    auto *appsBox = new QGroupBox(tr("Apps"));
    auto *appsForm = new QFormLayout(appsBox);
    for (const WatchedApp &app : kWatchedApps) {
        auto *status = new QLabel(tr("checking..."));
        m_appStatusLabels.append(status);
        appsForm->addRow(QStringLiteral("%1 (port %2)").arg(app.name).arg(app.port), status);
    }

    // Connected screens
    auto *screensBox = new QGroupBox(tr("Connected screens"));
    (new QVBoxLayout(screensBox))->addWidget(m_screensLabel);

    // Printer: updates when it is plugged / unplugged (TicketPrinter::statusChanged)
    auto *printerBox = new QGroupBox(tr("Printer"));
    auto *printerForm = new QFormLayout(printerBox);
    printerForm->addRow(tr("USB"), m_printerLabel);
    connect(m_printer, &TicketPrinter::statusChanged, this, &SetupWizard::refreshPrinter);

    auto *startButton = new QPushButton(tr("Start Ticket Reservation"));
    startButton->setMinimumHeight(60);
    connect(startButton, &QPushButton::clicked, this, &SetupWizard::finished);

    auto *layout = new QVBoxLayout(this);
    layout->addWidget(title);
    layout->addWidget(ipBox);
    layout->addWidget(appsBox);
    layout->addWidget(screensBox);
    layout->addWidget(printerBox);
    layout->addStretch();
    layout->addWidget(startButton);

    // Screens: update as soon as one is connected / disconnected.
    connect(qApp, &QGuiApplication::screenAdded, this, &SetupWizard::refreshScreens);
    connect(qApp, &QGuiApplication::screenRemoved, this, &SetupWizard::refreshScreens);
    connect(qApp, &QGuiApplication::primaryScreenChanged, this, &SetupWizard::refreshScreens);

    // IP addresses and app status: poll.
    auto *timer = new QTimer(this);
    connect(timer, &QTimer::timeout, this, &SetupWizard::refreshIpAddresses);
    connect(timer, &QTimer::timeout, this, &SetupWizard::checkApps);
    timer->start(kRefreshIntervalMs);

    refreshIpAddresses();
    refreshScreens();
    checkApps();
    refreshPrinter();
}

void SetupWizard::refreshPrinter()
{
    const QString green = QStringLiteral("color: green; font-weight: bold;");
    const QString red = QStringLiteral("color: red; font-weight: bold;");

    const QString device = m_printer->device();
    m_printerLabel->setText(device.isEmpty() ? tr("Not detected") : tr("Detected (%1)").arg(device));
    m_printerLabel->setStyleSheet(device.isEmpty() ? red : green);
}

void SetupWizard::refreshIpAddresses()
{
    QStringList lines;
    const auto interfaces = QNetworkInterface::allInterfaces();
    for (const QNetworkInterface &iface : interfaces) {
        const auto flags = iface.flags();
        if (!(flags & QNetworkInterface::IsUp) || (flags & QNetworkInterface::IsLoopBack))
            continue;
        for (const QNetworkAddressEntry &entry : iface.addressEntries()) {
            if (entry.ip().protocol() != QAbstractSocket::IPv4Protocol)
                continue;
            lines << QStringLiteral("%1: %2/%3")
                         .arg(iface.humanReadableName(), entry.ip().toString())
                         .arg(entry.prefixLength());
        }
    }
    m_ipLabel->setText(lines.isEmpty() ? tr("No network address") : lines.join('\n'));
}

void SetupWizard::refreshScreens()
{
    QStringList lines;
    const QScreen *primary = QGuiApplication::primaryScreen();
    const auto screens = QGuiApplication::screens();
    for (const QScreen *screen : screens) {
        const QRect g = screen->geometry();
        QString line = QStringLiteral("%1  %2x%3").arg(screen->name()).arg(g.width()).arg(g.height());
        if (screen == primary)
            line += tr("  (main)");
        lines << line;
    }
    m_screensLabel->setText(lines.isEmpty() ? tr("No screen") : lines.join('\n'));
}

void SetupWizard::checkApps()
{
    for (int i = 0; i < kWatchedApps.size(); ++i) {
        auto *socket = new QTcpSocket(this);

        // Report once: connected, error, or timeout (whichever comes first).
        auto report = [this, i, socket](bool running) {
            if (socket->property("reported").toBool())
                return;
            socket->setProperty("reported", true);
            setAppStatus(i, running);
            socket->abort();
            socket->deleteLater();
        };

        connect(socket, &QTcpSocket::connected, this, [report] { report(true); });
        connect(socket, &QTcpSocket::errorOccurred, this, [report] { report(false); });
        QTimer::singleShot(kPortTimeoutMs, socket, [report] { report(false); });

        socket->connectToHost(QHostAddress::LocalHost, kWatchedApps[i].port);
    }
}

void SetupWizard::setAppStatus(int index, bool running)
{
    QLabel *label = m_appStatusLabels.at(index);
    label->setText(running ? tr("Running") : tr("Not running"));
    label->setStyleSheet(running ? QStringLiteral("color: green; font-weight: bold;")
                                 : QStringLiteral("color: red; font-weight: bold;"));
}
