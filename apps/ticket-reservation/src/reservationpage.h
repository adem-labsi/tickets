#pragma once

#include <QHash>
#include <QWidget>

class QLabel;

// Barebones ticket reservation: one button per service, shows the issued ticket.
class ReservationPage : public QWidget
{
    Q_OBJECT

public:
    explicit ReservationPage(QWidget *parent = nullptr);

private:
    void issueTicket(const QString &prefix);

    QLabel *m_ticketLabel;
    QHash<QString, int> m_counters; // last number issued per service prefix
};
