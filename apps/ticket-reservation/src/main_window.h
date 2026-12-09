#pragma once

#include <QWidget>

#include "config.h"

class QStackedLayout;

// One fullscreen window, always on the primary screen.
// First boot: setup wizard -> kiosk. Later boots: kiosk only.
// There is no way back to the wizard once it is finished.
class main_window : public QWidget
{
    Q_OBJECT

public:
    explicit main_window(const kiosk_config &config, QWidget *parent = nullptr);
    void start();

private:
    void show_wizard();
    void show_kiosk();
    void place_on_primary_screen();

    static QString wizard_done_flag_path();

    kiosk_config m_config;
    QStackedLayout *m_stack;
};
