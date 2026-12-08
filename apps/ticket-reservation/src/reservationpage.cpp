#include "reservationpage.h"

#include <QLabel>
#include <QPushButton>
#include <QVBoxLayout>

#include "config.h"

ReservationPage::ReservationPage(QWidget *parent)
    : QWidget(parent)
    , m_ticketLabel(new QLabel)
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

    auto *layout = new QVBoxLayout(this);
    layout->addWidget(title);
    for (const Service &service : kServices) {
        auto *button = new QPushButton(service.label);
        button->setMinimumHeight(80);
        const QString prefix = service.prefix;
        connect(button, &QPushButton::clicked, this, [this, prefix] { issueTicket(prefix); });
        layout->addWidget(button);
    }
    layout->addStretch();
    layout->addWidget(m_ticketLabel);
    layout->addStretch();
}

void ReservationPage::issueTicket(const QString &prefix)
{
    const int number = ++m_counters[prefix];
    m_ticketLabel->setText(tr("Your ticket: %1-%2").arg(prefix).arg(number, 3, 10, QLatin1Char('0')));
}
