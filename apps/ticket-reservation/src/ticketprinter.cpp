#include "ticketprinter.h"

#include <QDateTime>
#include <QDir>
#include <QFile>
#include <QTimer>

#include <cerrno>
#include <cstring>
#include <fcntl.h>
#include <unistd.h>

#include "config.h"

TicketPrinter::TicketPrinter(QObject *parent)
    : QObject(parent)
{
    auto *timer = new QTimer(this);
    connect(timer, &QTimer::timeout, this, &TicketPrinter::refresh);
    timer->start(kRefreshIntervalMs);
    refresh();
}

void TicketPrinter::refresh()
{
    // First /dev/usb/lpN: created by the usblp driver when a printer is plugged in.
    const QStringList devices = QDir(QString::fromLatin1(kPrinterDeviceDir))
                                    .entryList({QStringLiteral("lp*")}, QDir::System, QDir::Name);
    const QString device = devices.isEmpty()
                               ? QString()
                               : QString::fromLatin1(kPrinterDeviceDir) + QLatin1Char('/') + devices.first();
    if (device != m_device) {
        m_device = device;
        emit statusChanged();
    }
}

QByteArray TicketPrinter::escPosTicket(const QString &ticketNumber, const QString &serviceLabel)
{
    QByteArray data;
    data += QByteArray::fromHex("1b40");     // initialize
    data += QByteArray::fromHex("1b6101");   // center
    data += serviceLabel.toUtf8() + "\n\n";
    data += QByteArray::fromHex("1d2111");   // double width + height
    data += ticketNumber.toLatin1() + "\n";
    data += QByteArray::fromHex("1d2100");   // normal size
    data += "\n" + QDateTime::currentDateTime().toString(QStringLiteral("yyyy-MM-dd hh:mm")).toLatin1() + "\n";
    data += QByteArray::fromHex("1b6404");   // feed 4 lines
    data += QByteArray::fromHex("1d5600");   // full cut
    return data;
}

bool TicketPrinter::printTicket(const QString &ticketNumber, const QString &serviceLabel, QString *error)
{
    refresh(); // printer may have been unplugged since the last check
    if (m_device.isEmpty()) {
        if (error)
            *error = QStringLiteral("No printer detected");
        return false;
    }

    // Non-blocking: if the printer is offline / out of paper the write fails
    // with EAGAIN instead of freezing the whole kiosk UI.
    const QByteArray path = QFile::encodeName(m_device);
    const int fd = ::open(path.constData(), O_WRONLY | O_NONBLOCK | O_CLOEXEC);
    if (fd < 0) {
        if (error)
            *error = QStringLiteral("%1: %2").arg(m_device, QString::fromLocal8Bit(std::strerror(errno)));
        return false;
    }

    const QByteArray data = escPosTicket(ticketNumber, serviceLabel);
    qsizetype written = 0;
    int err = 0;
    while (written < data.size()) {
        const ssize_t n = ::write(fd, data.constData() + written, size_t(data.size() - written));
        if (n > 0) {
            written += n;
        } else if (n < 0 && errno == EINTR) {
            continue;
        } else {
            err = (n < 0) ? errno : EIO;
            break;
        }
    }
    ::close(fd);

    if (written == data.size())
        return true;
    if (error) {
        *error = (err == EAGAIN || err == EWOULDBLOCK)
                     ? QStringLiteral("Printer not ready (offline or out of paper?)")
                     : QStringLiteral("%1: %2").arg(m_device, QString::fromLocal8Bit(std::strerror(err)));
    }
    return false;
}
