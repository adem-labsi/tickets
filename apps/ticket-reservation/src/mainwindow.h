#pragma once

#include <QWidget>

class QStackedLayout;

// One fullscreen window, always on the primary screen.
// First boot: setup wizard -> ticket reservation. Later boots: reservation only.
// There is no way back to the wizard once it is finished.
class MainWindow : public QWidget
{
    Q_OBJECT

public:
    explicit MainWindow(QWidget *parent = nullptr);
    void start();

private:
    void showWizard();
    void showReservation();
    void placeOnPrimaryScreen();

    static QString wizardDoneFlagPath();

    QStackedLayout *m_stack;
};
