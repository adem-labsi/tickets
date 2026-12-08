#include "reservationpage.h"

#include <QLabel>
#include <QPushButton>
#include <QVBoxLayout>

#include "config.h"
#include "ticketprinter.h"

ReservationPage::ReservationPage(TicketPrinter *printer, QWidget *parent)
    : QWidget(parent)
    , m_printer(printer)
    , m_ticketLabel(new QLabel)
    , m_printLabel(new QLabel)
{
    auto *title = new QLabel(tr("Choose a service"));
    QFont titleFont = title->font();
    titleFont.setPointSize(titleFont.pointSize() * 2);
    titleFont.setBold(true);
    title->setFont(titleFont);
    title->setAlignment(Qt::AlignCenter);

    QFont ticketFont = m_ticketLabel->font();
    ticketFont.setPointSize(ticketFont.pointSize() * 3);
    m_ticketLabel->setFont(ticketFont);
    m_ticketLabel->setAlignment(Qt::AlignCenter);
    m_printLabel->setAlignment(Qt::AlignCenter);

    auto *layout = new QVBoxLayout(this);
    layout->addWidget(title);
    for (const Service &service : kServices) {
        auto *button = new QPushButton(service.label);
        button->setMinimumHeight(80);
        const QString prefix = service.prefix;
        const QString label = service.label;
        connect(button, &QPushButton::clicked, this, [this, prefix, label] { issueTicket(prefix, label); });
        layout->addWidget(button);
    }
    layout->addStretch();
    layout->addWidget(m_ticketLabel);
    layout->addWidget(m_printLabel);
    layout->addStretch();
}

void ReservationPage::issueTicket(const QString &prefix, const QString &label)
{
    const int number = ++m_counters[prefix];
    const QString ticket = QStringLiteral("%1-%2").arg(prefix).arg(number, 3, 10, QLatin1Char('0'));
    m_ticketLabel->setText(tr("Your ticket: %1").arg(ticket));

    QString error;
    if (m_printer->printTicket(ticket, label, &error)) {
        m_printLabel->setText(tr("Printed"));
        m_printLabel->setStyleSheet(QStringLiteral("color: green;"));
    } else {
        m_printLabel->setText(tr("Not printed: %1").arg(error));
        m_printLabel->setStyleSheet(QStringLiteral("color: red;"));
    }
}
