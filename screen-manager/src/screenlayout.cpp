#include "screenlayout.h"

#include <QGuiApplication>
#include <QLoggingCategory>
#include <QScreen>
#include <algorithm>

Q_LOGGING_CATEGORY(lcLayout, "bq.layout")

ScreenLayout::ScreenLayout(QString kioskPreference, QString tvPreference, QObject *parent)
    : QObject(parent), m_kioskPref(std::move(kioskPreference)), m_tvPref(std::move(tvPreference))
{
    for (QScreen *s : QGuiApplication::screens())
        watch(s);
    connect(qGuiApp, &QGuiApplication::screenAdded, this, [this](QScreen *s) {
        watch(s);
        recompute();
    });
    connect(qGuiApp, &QGuiApplication::screenRemoved, this, [this] { recompute(); });
    recompute();
}

bool ScreenLayout::isInternal(const QString &name)
{
    return name.startsWith(QLatin1String("eDP")) || name.startsWith(QLatin1String("LVDS"))
        || name.startsWith(QLatin1String("DSI"));
}

void ScreenLayout::watch(QScreen *screen)
{
    connect(screen, &QScreen::geometryChanged, this, &ScreenLayout::recompute, Qt::UniqueConnection);
}

void ScreenLayout::recompute()
{
    struct Out { QString name; QRect geo; };
    QList<Out> outs;
    for (QScreen *s : QGuiApplication::screens())
        outs.append({ s->name(), s->geometry() });

    if (outs.isEmpty()) {
        m_virtual = m_kiosk = m_tv = QRect();
        m_kioskOutput.clear();
        m_tvOutput.clear();
        emit changed();
        return;
    }

    // Without xdg-output every screen may report position 0,0. Cage's "extend"
    // mode lays outputs out left to right, so fall back to that arrangement.
    bool overlap = false;
    for (int i = 0; i < outs.size() && !overlap; ++i)
        for (int j = i + 1; j < outs.size(); ++j)
            if (outs[i].geo.intersects(outs[j].geo)) { overlap = true; break; }
    if (overlap) {
        qCWarning(lcLayout) << "screens overlap (no position info?): assuming left-to-right order";
        int x = 0;
        for (Out &o : outs) {
            o.geo.moveTo(x, 0);
            x += o.geo.width();
        }
    }
    std::sort(outs.begin(), outs.end(), [](const Out &a, const Out &b) { return a.geo.x() < b.geo.x(); });

    QRect virt;
    for (const Out &o : outs)
        virt = virt.united(o.geo);

    auto find = [&](const QString &name) -> int {
        for (int i = 0; i < outs.size(); ++i)
            if (outs[i].name == name) return i;
        return -1;
    };

    // Explicit choices first, then automatic ones avoid what is already taken.
    const bool kioskAuto = m_kioskPref == QLatin1String("auto");
    const bool tvAuto = m_tvPref == QLatin1String("auto");
    int kiosk = kioskAuto ? -1 : find(m_kioskPref);
    int tv = tvAuto ? -1 : find(m_tvPref);
    if (!kioskAuto && kiosk < 0)
        qCWarning(lcLayout).noquote() << "kioskOutput" << m_kioskPref << "not connected, choosing automatically";
    if (!tvAuto && tv < 0)
        qCWarning(lcLayout).noquote() << "tvOutput" << m_tvPref << "not connected, choosing automatically";
    if (tv >= 0 && tv == kiosk)
        tv = -1; // same output asked for both: the kiosk wins

    if (kiosk < 0)
        for (int i = 0; i < outs.size(); ++i)
            if (i != tv && isInternal(outs[i].name)) { kiosk = i; break; }
    if (kiosk < 0)
        for (int i = 0; i < outs.size(); ++i)
            if (i != tv) { kiosk = i; break; }
    if (kiosk < 0) { // a single screen, explicitly given to the TV: the kiosk still needs it
        kiosk = tv;
        tv = -1;
    }
    if (tv < 0)
        for (int i = 0; i < outs.size(); ++i)
            if (i != kiosk && !isInternal(outs[i].name)) { tv = i; break; }
    if (tv < 0)
        for (int i = 0; i < outs.size(); ++i)
            if (i != kiosk) { tv = i; break; }

    const QPoint origin = virt.topLeft();
    m_virtual = virt;
    m_kiosk = outs[kiosk].geo.translated(-origin);
    m_kioskOutput = outs[kiosk].name;
    m_tv = tv >= 0 ? outs[tv].geo.translated(-origin) : QRect();
    m_tvOutput = tv >= 0 ? outs[tv].name : QString();

    QStringList all;
    for (const Out &o : outs)
        all << QStringLiteral("%1 %2x%3+%4+%5").arg(o.name).arg(o.geo.width()).arg(o.geo.height()).arg(o.geo.x()).arg(o.geo.y());
    qCInfo(lcLayout).noquote() << "outputs:" << all.join(QLatin1String(", "))
                               << "| kiosk ->" << m_kioskOutput
                               << "| tv ->" << (m_tvOutput.isEmpty() ? QStringLiteral("(none)") : m_tvOutput);
    emit changed();
}
