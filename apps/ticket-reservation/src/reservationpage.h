#pragma once

#include <QHash>
#include <QWidget>

class QLabel;
class TicketPrinter;

// Barebones ticket reservation: one button per service, prints and shows the ticket.
class ReservationPage : public QWidget
{
    Q_OBJECT

public:
    explicit ReservationPage(TicketPrinter *printer, QWidget *parent = nullptr);

private:
    void issueTicket(const QString &prefix, const QString &label);

    TicketPrinter *m_printer;
    QLabel *m_ticketLabel;
    QLabel *m_printLabel;
    QHash<QString, int> m_counters; // last number issued per service prefix
};
