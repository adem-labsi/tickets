#pragma once

#include <QList>
#include <QWidget>

class QLabel;
class QScreen;

// First-boot wizard: IP addresses, app ports/status, connected screens.
// Everything refreshes by itself; one button finishes it.
class SetupWizard : public QWidget
{
    Q_OBJECT

public:
    explicit SetupWizard(QWidget *parent = nullptr);

signals:
    void finished();

private:
    void refreshIpAddresses();
    void refreshScreens();
    void checkApps();
    void setAppStatus(int index, bool running);

    QLabel *m_ipLabel;
    QLabel *m_screensLabel;
    QList<QLabel *> m_appStatusLabels;
};
