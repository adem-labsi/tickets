#include "commands.h"

#include "log.h"

bool commands::run(const QString &command, const QVariantMap &)
{
    const std::function<void()> *h = nullptr;
    if (command == QLatin1String("identify"))
        h = &m_h.identify;
    else if (command == QLatin1String("reload"))
        h = &m_h.reload;
    else if (command == QLatin1String("restartApp"))
        h = &m_h.restart_app;
    else if (command == QLatin1String("clearCache"))
        h = &m_h.clear_cache;
    if (!h || !*h) {
        qCWarning(lc_cmd).noquote() << "unknown command" << command;
        return false;
    }
    qCInfo(lc_cmd).noquote() << command;
    (*h)();
    return true;
}
