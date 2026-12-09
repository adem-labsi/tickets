#include "setup_wizard.h"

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

setup_wizard::setup_wizard(QWidget *parent)
    : QWidget(parent)
    , m_ip_label(new QLabel)
    , m_screens_label(new QLabel)
{
    auto *title = new QLabel(tr("Setup"));
    QFont title_font = title->font();
    title_font.setPointSize(title_font.pointSize() * 2);
    title_font.setBold(true);
    title->setFont(title_font);

    auto *ip_box = new QGroupBox(tr("IP address"));
    (new QVBoxLayout(ip_box))->addWidget(m_ip_label);

    auto *apps_box = new QGroupBox(tr("Apps"));
    auto *apps_form = new QFormLayout(apps_box);
    for (const watched_app &app : k_watched_apps) {
        auto *status = new QLabel(tr("checking..."));
        m_app_status_labels.append(status);
        apps_form->addRow(QStringLiteral("%1 (port %2)").arg(app.name).arg(app.port), status);
    }

    auto *screens_box = new QGroupBox(tr("Connected screens"));
    (new QVBoxLayout(screens_box))->addWidget(m_screens_label);

    auto *start_button = new QPushButton(tr("Start Ticket Reservation"));
    start_button->setMinimumHeight(60);
    connect(start_button, &QPushButton::clicked, this, &setup_wizard::finished);

    auto *layout = new QVBoxLayout(this);
    layout->addWidget(title);
    layout->addWidget(ip_box);
    layout->addWidget(apps_box);
    layout->addWidget(screens_box);
    layout->addStretch();
    layout->addWidget(start_button);

    // Screens: update as soon as one is connected / disconnected.
    connect(qApp, &QGuiApplication::screenAdded, this, &setup_wizard::refresh_screens);
    connect(qApp, &QGuiApplication::screenRemoved, this, &setup_wizard::refresh_screens);
    connect(qApp, &QGuiApplication::primaryScreenChanged, this, &setup_wizard::refresh_screens);

    // IP addresses and app status: poll.
    auto *timer = new QTimer(this);
    connect(timer, &QTimer::timeout, this, &setup_wizard::refresh_ip_addresses);
    connect(timer, &QTimer::timeout, this, &setup_wizard::check_apps);
    timer->start(k_refresh_interval_ms);

    refresh_ip_addresses();
    refresh_screens();
    check_apps();
}

void setup_wizard::refresh_ip_addresses()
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
    m_ip_label->setText(lines.isEmpty() ? tr("No network address") : lines.join('\n'));
}

void setup_wizard::refresh_screens()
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
    m_screens_label->setText(lines.isEmpty() ? tr("No screen") : lines.join('\n'));
}

void setup_wizard::check_apps()
{
    for (int i = 0; i < k_watched_apps.size(); ++i) {
        auto *socket = new QTcpSocket(this);

        // Report once: connected, error, or timeout (whichever comes first).
        auto report = [this, i, socket](bool running) {
            if (socket->property("reported").toBool())
                return;
            socket->setProperty("reported", true);
            set_app_status(i, running);
            socket->abort();
            socket->deleteLater();
        };

        connect(socket, &QTcpSocket::connected, this, [report] { report(true); });
        connect(socket, &QTcpSocket::errorOccurred, this, [report] { report(false); });
        QTimer::singleShot(k_port_timeout_ms, socket, [report] { report(false); });

        socket->connectToHost(QHostAddress::LocalHost, k_watched_apps[i].port);
    }
}

void setup_wizard::set_app_status(int index, bool running)
{
    QLabel *label = m_app_status_labels.at(index);
    label->setText(running ? tr("Running") : tr("Not running"));
    label->setStyleSheet(running ? QStringLiteral("color: green; font-weight: bold;")
                                 : QStringLiteral("color: red; font-weight: bold;"));
}
