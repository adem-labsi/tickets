#include "commands.h"

#include "log.h"

bool Commands::run(const QString &command, const QVariantMap &)
{
    const std::function<void()> *h = nullptr;
    if (command == QLatin1String("identify"))
        h = &m_h.identify;
    else if (command == QLatin1String("reload"))
        h = &m_h.reload;
    else if (command == QLatin1String("restartApp"))
        h = &m_h.restartApp;
    else if (command == QLatin1String("clearCache"))
        h = &m_h.clearCache;
    if (!h || !*h) {
        qCWarning(lcCmd).noquote() << "unknown command" << command;
        return false;
    }
    qCInfo(lcCmd).noquote() << command;
    (*h)();
    return true;
}
