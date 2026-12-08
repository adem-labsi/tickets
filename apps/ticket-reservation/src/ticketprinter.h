#pragma once

#include <QObject>
#include <QString>

// USB receipt (ESC/POS) printer, found as /dev/usb/lpN (Linux usblp driver).
// Detection refreshes by itself; statusChanged() fires on plug / unplug.
class TicketPrinter : public QObject
{
    Q_OBJECT

public:
    explicit TicketPrinter(QObject *parent = nullptr);

    QString device() const { return m_device; } // empty if no printer
    bool isDetected() const { return !m_device.isEmpty(); }

    // Prints one ticket. On failure returns false and sets *error.
    bool printTicket(const QString &ticketNumber, const QString &serviceLabel, QString *error);

signals:
    void statusChanged();

private:
    void refresh();
    static QByteArray escPosTicket(const QString &ticketNumber, const QString &serviceLabel);

    QString m_device;
};
