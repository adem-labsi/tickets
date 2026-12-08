#pragma once

#include <QList>
#include <QWidget>

class QLabel;
class QScreen;
class TicketPrinter;

// First-boot wizard: IP addresses, app ports/status, connected screens, printer.
// Everything refreshes by itself; one button finishes it.
class SetupWizard : public QWidget
{
    Q_OBJECT

public:
    explicit SetupWizard(TicketPrinter *printer, QWidget *parent = nullptr);

signals:
    void finished();

private:
    void refreshIpAddresses();
    void refreshScreens();
    void checkApps();
    void setAppStatus(int index, bool running);
    void refreshPrinter();

    TicketPrinter *m_printer;
    QLabel *m_ipLabel;
    QLabel *m_printerLabel;
    QLabel *m_screensLabel;
    QList<QLabel *> m_appStatusLabels;
};
