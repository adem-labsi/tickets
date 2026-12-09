#pragma once

#include <QList>
#include <QWidget>

class QLabel;

// First-boot wizard: IP addresses, app ports/status, connected screens.
// Everything refreshes by itself; one button finishes it.
class setup_wizard : public QWidget
{
    Q_OBJECT

public:
    explicit setup_wizard(QWidget *parent = nullptr);

signals:
    void finished();

private:
    void refresh_ip_addresses();
    void refresh_screens();
    void check_apps();
    void set_app_status(int index, bool running);

    QLabel *m_ip_label;
    QLabel *m_screens_label;
    QList<QLabel *> m_app_status_labels;
};
