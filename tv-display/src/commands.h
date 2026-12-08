#pragma once
// display.command from the dashboard: identify, reload, restartApp, clearCache.
#include <QString>
#include <QVariantMap>
#include <functional>

class Commands
{
public:
    struct Handlers {
        std::function<void()> identify, reload, restartApp, clearCache;
    };
    explicit Commands(Handlers h) : m_h(std::move(h)) {}
    // Returns false for an unknown command.
    bool run(const QString &command, const QVariantMap &args);

private:
    Handlers m_h;
};
