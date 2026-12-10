#include "setup_wizard.h"

#include <QDir>
#include <QFile>
#include <QFormLayout>
#include <QGroupBox>
#include <QHostAddress>
#include <QLabel>
#include <QNetworkInterface>
#include <QPushButton>
#include <QTcpSocket>
#include <QTimer>
#include <QVBoxLayout>

#include <algorithm>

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
    // The button right under the content, not pinned to the bottom edge: it
    // stays reachable even if the window is taller than the screen.
    layout->addSpacing(24);
    layout->addWidget(start_button);
    layout->addStretch();

    // IP addresses, screens and app status: poll.
    auto *timer = new QTimer(this);
    connect(timer, &QTimer::timeout, this, &setup_wizard::refresh_ip_addresses);
    connect(timer, &QTimer::timeout, this, &setup_wizard::refresh_screens);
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

static QString read_sysfs_line(const QString &path)
{
    QFile file(path);
    if (!file.open(QIODevice::ReadOnly))
        return {};
    return QString::fromUtf8(file.readLine()).trimmed();
}

// The kiosk runs inside bq-screen-manager's compositor, which gives its apps
// one output spanning every screen: QGuiApplication::screens() never sees the
// real monitors, their sizes or a plug / unplug. Read the DRM connectors from
// sysfs instead: name, and the preferred mode (the one Cage uses).
void setup_wizard::refresh_screens()
{
    struct connector_t { int id; QString name; QString mode; };
    QList<connector_t> connectors;

    const QDir drm(QStringLiteral("/sys/class/drm"));
    const auto entries = drm.entryList({QStringLiteral("card*-*")}, QDir::AllEntries | QDir::NoDotAndDotDot);
    for (const QString &entry : entries) {
        const QString dir = drm.filePath(entry);
        if (read_sysfs_line(dir + QStringLiteral("/status")) != QLatin1String("connected"))
            continue;
        connector_t c;
        c.id = read_sysfs_line(dir + QStringLiteral("/connector_id")).toInt();
        c.name = entry.mid(entry.indexOf(QLatin1Char('-')) + 1); // card0-HDMI-A-1 -> HDMI-A-1
        c.mode = read_sysfs_line(dir + QStringLiteral("/modes"));
        connectors.append(c);
    }
    // Connector order = Cage's left-to-right order.
    std::sort(connectors.begin(), connectors.end(),
              [](const connector_t &a, const connector_t &b) { return a.id < b.id; });

    QStringList lines;
    for (const connector_t &c : connectors)
        lines << (c.mode.isEmpty() ? c.name : QStringLiteral("%1  %2").arg(c.name, c.mode));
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
