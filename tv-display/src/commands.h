#pragma once
// display.command from the dashboard: identify, reload, restartApp, clearCache.
#include <QString>
#include <QVariantMap>
#include <functional>

class commands
{
public:
    struct handlers {
        std::function<void()> identify, reload, restart_app, clear_cache;
    };
    explicit commands(handlers h) : m_h(std::move(h)) {}
    // Returns false for an unknown command.
    bool run(const QString &command, const QVariantMap &args);

private:
    handlers m_h;
};
