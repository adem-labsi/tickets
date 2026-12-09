#pragma once

#include <QJsonObject>
#include <QTimer>
#include <QWidget>

#include "config.h"

class QLabel;
class QStackedLayout;
class QBoxLayout;
class api_client;

// The ticket kiosk. Everything it shows comes from GET /live?client=kiosk:
// services, waiting counts and estimates, texts in the chosen language,
// layout (kiosk.template), languages, idle timeout. A ticket is issued
// with POST /tickets and printed (ticket_printer).
//
// Pages: start (services) -> priority choice (only when the bank has
// priority categories) -> result (number, printing) -> back to start.
// The start page shows the closed screen outside opening hours and a
// banner while the server can't be reached.
class kiosk_window : public QWidget
{
    Q_OBJECT

public:
    explicit kiosk_window(const kiosk_config &config, QWidget *parent = nullptr);

protected:
    bool eventFilter(QObject *watched, QEvent *event) override;

private:
    QString t(const QString &key, const QMap<QString, QString> &vars = {}) const;
    // The customer's language, else kiosk.default_language.
    QString lang() const;
    QJsonObject live() const;

    void rebuild_start();
    void choose_service(const QJsonObject &service);
    void issue(const QJsonObject &service, int priority_category_id);
    void show_result(const QJsonObject &ticket, const QJsonObject &service);
    void print(const QJsonObject &ticket);
    void show_message(const QString &text);
    void go_start();
    void set_language(const QString &code);
    void restart_idle();
    QString next_opening() const;
    void autotest_step();

    kiosk_config m_config;
    api_client *m_api;
    QString m_lang; // chosen by the customer; empty = the default language
    QStackedLayout *m_pages;
    QWidget *m_start;
    QWidget *m_priority;
    QWidget *m_result;
    QWidget *m_message;
    QLabel *m_result_title;
    QLabel *m_result_number;
    QLabel *m_result_service;
    QLabel *m_result_queue;
    QLabel *m_result_status;
    QLabel *m_message_label;
    QTimer m_idle;
    QTimer m_back_to_start;
    bool m_busy = false;
    bool m_autotest_done = false;
};
