#include "kiosk_window.h"

#include <QApplication>
#include <QEvent>
#include <QGridLayout>
#include <QJsonArray>
#include <QLabel>
#include <QPushButton>
#include <QStackedLayout>
#include <QTime>
#include <QVBoxLayout>
#include <QtMath>

#include "api_client.h"
#include "texts.h"
#include "ticket_printer.h"

namespace {

constexpr int k_result_ms = 8000;  // the result page goes back to the start
constexpr int k_message_ms = 5000; // a message page goes back to the start

QFont scaled(const QFont &base, double factor, bool bold = false)
{
    QFont f = base;
    f.setPointSizeF(base.pointSizeF() * factor);
    f.setBold(bold);
    return f;
}

QLabel *big_label(double factor, bool bold = false)
{
    auto *l = new QLabel;
    l->setAlignment(Qt::AlignCenter);
    l->setWordWrap(true);
    l->setFont(scaled(l->font(), factor, bold));
    return l;
}

void clear_layout(QLayout *layout)
{
    while (QLayoutItem *item = layout->takeAt(0)) {
        if (QWidget *w = item->widget()) {
            // Detached now, deleted later: a rebuilt page never reaches an old button.
            w->hide();
            w->setParent(nullptr);
            w->deleteLater();
        }
        else if (item->layout())
            clear_layout(item->layout());
        delete item;
    }
}

} // namespace

kiosk_window::kiosk_window(const kiosk_config &config, QWidget *parent)
    : QWidget(parent)
    , m_config(config)
    , m_api(new api_client(config.server, config.branch_id, this))
    , m_pages(new QStackedLayout(this))
    , m_start(new QWidget)
    , m_priority(new QWidget)
    , m_result(new QWidget)
    , m_message(new QWidget)
    , m_result_title(big_label(2.2))
    , m_result_number(big_label(7, true))
    , m_result_service(big_label(2))
    , m_result_queue(big_label(1.5))
    , m_result_status(big_label(1.8))
    , m_message_label(big_label(2.5, true))
{
    new QVBoxLayout(m_start);
    new QVBoxLayout(m_priority);

    auto *result_layout = new QVBoxLayout(m_result);
    result_layout->addStretch();
    result_layout->addWidget(m_result_title);
    result_layout->addWidget(m_result_number);
    result_layout->addWidget(m_result_service);
    result_layout->addWidget(m_result_queue);
    result_layout->addSpacing(40);
    result_layout->addWidget(m_result_status);
    result_layout->addStretch();

    auto *message_layout = new QVBoxLayout(m_message);
    message_layout->addStretch();
    message_layout->addWidget(m_message_label);
    message_layout->addStretch();

    for (QWidget *page : {m_start, m_priority, m_result, m_message})
        m_pages->addWidget(page);

    m_back_to_start.setSingleShot(true);
    connect(&m_back_to_start, &QTimer::timeout, this, &kiosk_window::go_start);
    m_idle.setSingleShot(true);
    connect(&m_idle, &QTimer::timeout, this, [this] {
        // Back to the start, in the default language, for the next customer.
        m_lang.clear();
        go_start();
    });
    qApp->installEventFilter(this);

    connect(m_api, &api_client::live_changed, this, [this] {
        if (m_pages->currentWidget() == m_start)
            rebuild_start();
        autotest_step();
    });
    connect(m_api, &api_client::status_changed, this, [this] {
        if (m_pages->currentWidget() == m_start)
            rebuild_start();
    });
    connect(m_api, &api_client::online_changed, this, [this] {
        if (m_pages->currentWidget() == m_start)
            rebuild_start();
    });
    rebuild_start();
    m_api->start();
}

QJsonObject kiosk_window::live() const { return m_api->live(); }

QString kiosk_window::lang() const
{
    if (!m_lang.isEmpty())
        return m_lang;
    return texts::setting(live(), QStringLiteral("kiosk.default_language")).toString(QStringLiteral("fr"));
}

QString kiosk_window::t(const QString &key, const QMap<QString, QString> &vars) const
{
    return texts::text(live(), key, lang(), vars);
}

bool kiosk_window::eventFilter(QObject *watched, QEvent *event)
{
    if (event->type() == QEvent::MouseButtonPress || event->type() == QEvent::TouchBegin)
        restart_idle();
    return QWidget::eventFilter(watched, event);
}

void kiosk_window::restart_idle()
{
    const int sec = texts::setting(live(), QStringLiteral("kiosk.idle_timeout_sec")).toInt(30);
    m_idle.start(qMax(sec, 10) * 1000);
}

void kiosk_window::set_language(const QString &code)
{
    m_lang = code;
    setLayoutDirection(code == QLatin1String("ar") ? Qt::RightToLeft : Qt::LeftToRight);
    rebuild_start();
}

void kiosk_window::go_start()
{
    m_back_to_start.stop();
    m_busy = false;
    rebuild_start();
    m_pages->setCurrentWidget(m_start);
}

QString kiosk_window::next_opening() const
{
    // The first opening of hours.weekly after now (branch local time from the status).
    const QJsonObject weekly = texts::setting(live(), QStringLiteral("hours.weekly")).toObject();
    const QString now = m_api->status().value(QLatin1String("local_time")).toString();
    const int today = QDate::currentDate().dayOfWeek() % 7; // 0 = Sunday, as in hours.weekly
    for (int d = 0; d < 7; ++d) {
        const QJsonArray ranges = weekly.value(QString::number((today + d) % 7)).toArray();
        for (const QJsonValue &r : ranges) {
            const QString from = r.toObject().value(QLatin1String("from")).toString();
            if (d > 0 || from > now)
                return from;
        }
    }
    return {};
}

void kiosk_window::rebuild_start()
{
    const QJsonObject l = live();
    setLayoutDirection(lang() == QLatin1String("ar") ? Qt::RightToLeft : Qt::LeftToRight);

    auto *layout = static_cast<QVBoxLayout *>(m_start->layout());
    clear_layout(layout);

    auto *welcome = big_label(2.5, true);
    welcome->setText(texts::localized(texts::setting(l, QStringLiteral("kiosk.welcome_text")), lang()));
    layout->addWidget(welcome);

    if (l.isEmpty()) { // nothing read yet
        auto *wait = big_label(2);
        wait->setText(m_api->online() ? QString() : QStringLiteral("…"));
        layout->addStretch();
        layout->addWidget(wait);
        layout->addStretch();
        return;
    }

    // Languages
    const QJsonArray langs = texts::setting(l, QStringLiteral("kiosk.languages")).toArray();
    if (langs.size() > 1) {
        auto *row = new QHBoxLayout;
        row->addStretch();
        static const QMap<QString, QString> names{{QStringLiteral("ar"), QStringLiteral("العربية")},
                                                  {QStringLiteral("fr"), QStringLiteral("Français")},
                                                  {QStringLiteral("en"), QStringLiteral("English")}};
        for (const QJsonValue &v : langs) {
            const QString code = v.toString();
            auto *b = new QPushButton(names.value(code, code));
            b->setMinimumSize(160, 60);
            b->setCheckable(true);
            b->setChecked(code == lang());
            b->setObjectName(QStringLiteral("lang_") + code);
            connect(b, &QPushButton::clicked, this, [this, code] { set_language(code); });
            row->addWidget(b);
        }
        row->addStretch();
        layout->addLayout(row);
    }

    if (!m_api->online()) {
        auto *banner = big_label(1.6, true);
        banner->setStyleSheet(QStringLiteral("color: white; background: #B00020; padding: 12px;"));
        banner->setText(t(QStringLiteral("kiosk.offline")));
        layout->addWidget(banner);
    }

    const QJsonObject status = m_api->status();
    if (!status.isEmpty() && !status.value(QLatin1String("open")).toBool(true)) {
        auto *closed = big_label(3, true);
        closed->setText(t(QStringLiteral("kiosk.branch_closed")));
        auto *opens = big_label(2);
        const QString at = next_opening();
        if (!at.isEmpty())
            opens->setText(t(QStringLiteral("kiosk.opens_at"), {{QStringLiteral("time"), at}}));
        layout->addStretch();
        layout->addWidget(closed);
        layout->addWidget(opens);
        layout->addStretch();
        return;
    }

    auto *title = big_label(2, true);
    title->setText(t(QStringLiteral("kiosk.choose_service")));
    layout->addWidget(title);

    // Services, as kiosk.template lays them out
    const QString tpl = texts::setting(l, QStringLiteral("kiosk.template")).toString(QStringLiteral("grid"));
    const bool show_count = texts::setting(l, QStringLiteral("kiosk.show_waiting_count")).toBool(true);
    const bool show_wait = texts::setting(l, QStringLiteral("kiosk.show_estimated_wait")).toBool(false);
    QHash<int, QJsonObject> queues;
    for (const QJsonValue &q : l.value(QLatin1String("queues")).toArray())
        queues.insert(q.toObject().value(QLatin1String("service_id")).toInt(), q.toObject());

    QList<QPushButton *> buttons;
    for (const QJsonValue &v : l.value(QLatin1String("services")).toArray()) {
        const QJsonObject s = v.toObject();
        if (!s.value(QLatin1String("active")).toBool(true))
            continue;
        QString label = texts::localized(s.value(QLatin1String("name")), lang());
        const QJsonObject q = queues.value(s.value(QLatin1String("id")).toInt());
        QStringList info;
        if (show_count)
            info << t(QStringLiteral("kiosk.people_waiting"),
                      {{QStringLiteral("count"), QString::number(q.value(QLatin1String("waiting_count")).toInt())}});
        if (show_wait && q.value(QLatin1String("estimated_wait_sec")).isDouble())
            info << t(QStringLiteral("kiosk.estimated_wait"),
                      {{QStringLiteral("minutes"), QString::number(qCeil(q.value(QLatin1String("estimated_wait_sec")).toDouble() / 60.0))}});
        if (!info.isEmpty())
            label += QLatin1Char('\n') + info.join(QStringLiteral("  ·  "));
        auto *b = new QPushButton(label);
        b->setObjectName(QStringLiteral("service_") + s.value(QLatin1String("code")).toString());
        b->setFont(scaled(b->font(), tpl == QLatin1String("largeButtons") ? 2.2 : 1.6, true));
        b->setMinimumHeight(tpl == QLatin1String("largeButtons") ? 160 : 100);
        b->setEnabled(m_api->online());
        const QString color = s.value(QLatin1String("color")).toString();
        if (!color.isEmpty())
            b->setStyleSheet(QStringLiteral("QPushButton { border-left: 12px solid %1; }").arg(color));
        connect(b, &QPushButton::clicked, this, [this, s] { choose_service(s); });
        buttons << b;
    }
    if (tpl == QLatin1String("grid")) {
        auto *grid = new QGridLayout;
        const int cols = buttons.size() > 6 ? 3 : 2;
        for (int i = 0; i < buttons.size(); ++i)
            grid->addWidget(buttons[i], i / cols, i % cols);
        layout->addLayout(grid);
    } else {
        for (QPushButton *b : buttons)
            layout->addWidget(b);
    }
    layout->addStretch();
}

void kiosk_window::choose_service(const QJsonObject &service)
{
    if (m_busy)
        return;
    restart_idle();
    const QJsonArray categories = live().value(QLatin1String("priority_categories")).toArray();
    if (categories.isEmpty()) {
        issue(service, 0);
        return;
    }
    // Ask for a priority category; the first button takes a normal ticket.
    auto *layout = static_cast<QVBoxLayout *>(m_priority->layout());
    clear_layout(layout);
    auto *title = big_label(2.2, true);
    title->setText(texts::localized(service.value(QLatin1String("name")), lang()));
    layout->addWidget(title);
    auto add = [&](const QString &text, int category, const QString &name) {
        auto *b = new QPushButton(text);
        b->setObjectName(name);
        b->setMinimumHeight(100);
        b->setFont(scaled(b->font(), 1.6, true));
        connect(b, &QPushButton::clicked, this, [this, service, category] { issue(service, category); });
        layout->addWidget(b);
    };
    add(t(QStringLiteral("kiosk.take_ticket")), 0, QStringLiteral("priority_none"));
    for (const QJsonValue &c : categories)
        add(texts::localized(c.toObject().value(QLatin1String("name")), lang()), c.toObject().value(QLatin1String("id")).toInt(),
            QStringLiteral("priority_%1").arg(c.toObject().value(QLatin1String("id")).toInt()));
    auto *back = new QPushButton(t(QStringLiteral("kiosk.back")));
    back->setMinimumHeight(70);
    connect(back, &QPushButton::clicked, this, &kiosk_window::go_start);
    layout->addStretch();
    layout->addWidget(back);
    m_pages->setCurrentWidget(m_priority);
    QTimer::singleShot(0, this, &kiosk_window::autotest_step);
}

void kiosk_window::issue(const QJsonObject &service, int priority_category_id)
{
    if (m_busy)
        return;
    m_busy = true;
    m_api->issue_ticket(service.value(QLatin1String("id")).toInt(), priority_category_id, lang(),
                        [this, service](const api_client::issue_result &r) {
        if (r.ok) {
            show_result(r.ticket, service);
            return;
        }
        m_busy = false;
        static const QMap<QString, QString> messages{
            {QStringLiteral("branch_closed"), QStringLiteral("kiosk.branch_closed")},
            {QStringLiteral("branch_inactive"), QStringLiteral("kiosk.branch_closed")},
            {QStringLiteral("daily_limit_reached"), QStringLiteral("kiosk.daily_limit_reached")},
            {QStringLiteral("offline"), QStringLiteral("kiosk.offline")},
        };
        show_message(t(messages.value(r.error_code, QStringLiteral("kiosk.service_unavailable"))));
    });
}

void kiosk_window::show_result(const QJsonObject &ticket, const QJsonObject &service)
{
    m_result_title->setText(t(QStringLiteral("kiosk.your_number")));
    m_result_number->setText(ticket.value(QLatin1String("number")).toString());
    m_result_service->setText(texts::localized(service.value(QLatin1String("name")), lang()));
    QStringList info;
    const QJsonValue pos = ticket.value(QLatin1String("position"));
    if (pos.isDouble())
        info << t(QStringLiteral("kiosk.people_waiting"), {{QStringLiteral("count"), QString::number(qMax(0, pos.toInt() - 1))}});
    const QJsonValue wait = ticket.value(QLatin1String("estimated_wait_sec"));
    if (wait.isDouble() && texts::setting(live(), QStringLiteral("kiosk.show_estimated_wait")).toBool(false))
        info << t(QStringLiteral("kiosk.estimated_wait"), {{QStringLiteral("minutes"), QString::number(qCeil(wait.toDouble() / 60.0))}});
    m_result_queue->setText(info.join(QStringLiteral("  ·  ")));
    m_result_status->setText(t(QStringLiteral("kiosk.printing")));
    m_pages->setCurrentWidget(m_result);
    print(ticket);
    m_back_to_start.start(k_result_ms);
}

void kiosk_window::print(const QJsonObject &ticket)
{
    auto send = [this, ticket](const QImage &logo) {
        const bool ok = ticket_printer::send(m_config.printer, ticket_printer::build(live(), ticket, logo));
        m_result_status->setText(t(ok ? QStringLiteral("kiosk.take_ticket") : QStringLiteral("kiosk.printer_error")));
        m_result_status->setStyleSheet(ok ? QString() : QStringLiteral("color: #B00020;"));
        m_busy = false;
        autotest_step();
    };
    const QJsonValue logo_id = texts::setting(live(), QStringLiteral("ticket.logo"));
    const bool wants_logo = texts::setting(live(), QStringLiteral("ticket.fields")).toArray().contains(QStringLiteral("logo"));
    if (logo_id.isDouble() && wants_logo) {
        m_api->fetch_asset(logo_id.toInt(), [send](const QByteArray &bytes) { send(QImage::fromData(bytes)); });
        return;
    }
    send({});
}

void kiosk_window::show_message(const QString &text)
{
    m_message_label->setText(text);
    m_pages->setCurrentWidget(m_message);
    m_back_to_start.start(k_message_ms);
}

// Headless runs for tests: BQ_SCREENSHOT_START=<file.png> saves the start
// page once /live is read and quits; BQ_AUTO_SERVICE=<service code> takes
// a ticket (normal priority), BQ_SCREENSHOT=<file.png> saves the result
// page and quits.
void kiosk_window::autotest_step()
{
    const QString start_shot = qEnvironmentVariable("BQ_SCREENSHOT_START");
    if (!start_shot.isEmpty() && !live().isEmpty()) {
        QTimer::singleShot(200, this, [this, start_shot] {
            grab().save(start_shot);
            qApp->quit();
        });
        return;
    }
    const QString code = qEnvironmentVariable("BQ_AUTO_SERVICE");
    if (code.isEmpty())
        return;
    if (!m_autotest_done && !live().isEmpty() && m_pages->currentWidget() == m_start) {
        m_autotest_done = true;
        if (auto *b = m_start->findChild<QPushButton *>(QStringLiteral("service_") + code))
            QMetaObject::invokeMethod(b, &QPushButton::click, Qt::QueuedConnection);
        else
            qWarning("autotest: no service %s", qPrintable(code));
        return;
    }
    if (m_pages->currentWidget() == m_priority) {
        if (auto *b = m_priority->findChild<QPushButton *>(QStringLiteral("priority_none")))
            QMetaObject::invokeMethod(b, &QPushButton::click, Qt::QueuedConnection);
        return;
    }
    if (m_autotest_done && !m_busy && m_pages->currentWidget() == m_result) {
        const QString shot = qEnvironmentVariable("BQ_SCREENSHOT");
        if (!shot.isEmpty())
            grab().save(shot);
        QTimer::singleShot(0, qApp, &QApplication::quit);
    }
}
