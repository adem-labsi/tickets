#include "screenlayout.h"

#include <QGuiApplication>
#include <QLoggingCategory>
#include <QScreen>
#include <algorithm>

Q_LOGGING_CATEGORY(lc_layout, "bq.layout")

screen_layout::screen_layout(QString kiosk_preference, QString tv_preference, QObject *parent)
    : QObject(parent), m_kiosk_pref(std::move(kiosk_preference)), m_tv_pref(std::move(tv_preference))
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

bool screen_layout::is_internal(const QString &name)
{
    return name.startsWith(QLatin1String("eDP")) || name.startsWith(QLatin1String("LVDS"))
        || name.startsWith(QLatin1String("DSI"));
}

void screen_layout::watch(QScreen *screen)
{
    connect(screen, &QScreen::geometryChanged, this, &screen_layout::recompute, Qt::UniqueConnection);
}

void screen_layout::recompute()
{
    struct out_t { QString name; QRect geo; };
    QList<out_t> outs;
    for (QScreen *s : QGuiApplication::screens())
        outs.append({ s->name(), s->geometry() });

    if (outs.isEmpty()) {
        m_virtual = m_kiosk = m_tv = QRect();
        m_kiosk_output.clear();
        m_tv_output.clear();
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
        qCWarning(lc_layout) << "screens overlap (no position info?): assuming left-to-right order";
        int x = 0;
        for (out_t &o : outs) {
            o.geo.moveTo(x, 0);
            x += o.geo.width();
        }
    }
    std::sort(outs.begin(), outs.end(), [](const out_t &a, const out_t &b) { return a.geo.x() < b.geo.x(); });

    QRect virt;
    for (const out_t &o : outs)
        virt = virt.united(o.geo);

    auto find = [&](const QString &name) -> int {
        for (int i = 0; i < outs.size(); ++i)
            if (outs[i].name == name) return i;
        return -1;
    };

    // Explicit choices first, then automatic ones avoid what is already taken.
    const bool kiosk_auto = m_kiosk_pref == QLatin1String("auto");
    const bool tv_auto = m_tv_pref == QLatin1String("auto");
    int kiosk = kiosk_auto ? -1 : find(m_kiosk_pref);
    int tv = tv_auto ? -1 : find(m_tv_pref);
    if (!kiosk_auto && kiosk < 0)
        qCWarning(lc_layout).noquote() << "kiosk_output" << m_kiosk_pref << "not connected, choosing automatically";
    if (!tv_auto && tv < 0)
        qCWarning(lc_layout).noquote() << "tv_output" << m_tv_pref << "not connected, choosing automatically";
    if (tv >= 0 && tv == kiosk)
        tv = -1; // same output asked for both: the kiosk wins

    if (kiosk < 0)
        for (int i = 0; i < outs.size(); ++i)
            if (i != tv && is_internal(outs[i].name)) { kiosk = i; break; }
    if (kiosk < 0)
        for (int i = 0; i < outs.size(); ++i)
            if (i != tv) { kiosk = i; break; }
    if (kiosk < 0) { // a single screen, explicitly given to the TV: the kiosk still needs it
        kiosk = tv;
        tv = -1;
    }
    if (tv < 0)
        for (int i = 0; i < outs.size(); ++i)
            if (i != kiosk && !is_internal(outs[i].name)) { tv = i; break; }
    if (tv < 0)
        for (int i = 0; i < outs.size(); ++i)
            if (i != kiosk) { tv = i; break; }

    const QPoint origin = virt.topLeft();
    m_virtual = virt;
    m_kiosk = outs[kiosk].geo.translated(-origin);
    m_kiosk_output = outs[kiosk].name;
    m_tv = tv >= 0 ? outs[tv].geo.translated(-origin) : QRect();
    m_tv_output = tv >= 0 ? outs[tv].name : QString();

    QStringList all;
    for (const out_t &o : outs)
        all << QStringLiteral("%1 %2x%3+%4+%5").arg(o.name).arg(o.geo.width()).arg(o.geo.height()).arg(o.geo.x()).arg(o.geo.y());
    qCInfo(lc_layout).noquote() << "outputs:" << all.join(QLatin1String(", "))
                               << "| kiosk ->" << m_kiosk_output
                               << "| tv ->" << (m_tv_output.isEmpty() ? QStringLiteral("(none)") : m_tv_output);
    emit changed();
}
