#pragma once

#include <QObject>
#include <QRect>
#include <QString>

class QScreen;

// Decides which part of the (single) Cage window belongs to the kiosk and
// which to the TV, from the screens Cage exposes.
class ScreenLayout : public QObject
{
    Q_OBJECT
    Q_PROPERTY(QRect virtualRect READ virtualRect NOTIFY changed)
    Q_PROPERTY(QRect kioskRect READ kioskRect NOTIFY changed)
    Q_PROPERTY(QRect tvRect READ tvRect NOTIFY changed)
    Q_PROPERTY(QString kioskOutput READ kioskOutput NOTIFY changed)
    Q_PROPERTY(QString tvOutput READ tvOutput NOTIFY changed)

public:
    ScreenLayout(QString kioskPreference, QString tvPreference, QObject *parent = nullptr);

    QRect virtualRect() const { return m_virtual; }
    QRect kioskRect() const { return m_kiosk; }   // relative to virtualRect
    QRect tvRect() const { return m_tv; }         // relative to virtualRect; empty = no TV screen
    QString kioskOutput() const { return m_kioskOutput; }
    QString tvOutput() const { return m_tvOutput; }

    static bool isInternal(const QString &outputName);

signals:
    void changed();

private:
    void watch(QScreen *screen);
    void recompute();

    QString m_kioskPref;
    QString m_tvPref;
    QRect m_virtual;
    QRect m_kiosk;
    QRect m_tv;
    QString m_kioskOutput;
    QString m_tvOutput;
};
