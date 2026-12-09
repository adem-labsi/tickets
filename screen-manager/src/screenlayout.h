#pragma once

#include <QObject>
#include <QRect>
#include <QString>

class QScreen;

// Decides which part of the (single) Cage window belongs to the kiosk and
// which to the TV, from the screens Cage exposes.
class screen_layout : public QObject
{
    Q_OBJECT
    Q_PROPERTY(QRect virtual_rect READ virtual_rect NOTIFY changed)
    Q_PROPERTY(QRect kiosk_rect READ kiosk_rect NOTIFY changed)
    Q_PROPERTY(QRect tv_rect READ tv_rect NOTIFY changed)
    Q_PROPERTY(QString kiosk_output READ kiosk_output NOTIFY changed)
    Q_PROPERTY(QString tv_output READ tv_output NOTIFY changed)

public:
    screen_layout(QString kiosk_preference, QString tv_preference, QObject *parent = nullptr);

    QRect virtual_rect() const { return m_virtual; }
    QRect kiosk_rect() const { return m_kiosk; }   // relative to virtual_rect
    QRect tv_rect() const { return m_tv; }         // relative to virtual_rect; empty = no TV screen
    QString kiosk_output() const { return m_kiosk_output; }
    QString tv_output() const { return m_tv_output; }

    static bool is_internal(const QString &output_name);

signals:
    void changed();

private:
    void watch(QScreen *screen);
    void recompute();

    QString m_kiosk_pref;
    QString m_tv_pref;
    QRect m_virtual;
    QRect m_kiosk;
    QRect m_tv;
    QString m_kiosk_output;
    QString m_tv_output;
};
