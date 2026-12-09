#pragma once
// Logging categories. The message texts are stable: the old tests/mock-integration.sh (removed)
// greps them (see specs/001-tv-display/contracts/config.md).
#include <QLoggingCategory>

Q_DECLARE_LOGGING_CATEGORY(lcNet)
Q_DECLARE_LOGGING_CATEGORY(lcState)
Q_DECLARE_LOGGING_CATEGORY(lcVoice)
Q_DECLARE_LOGGING_CATEGORY(lcAds)
Q_DECLARE_LOGGING_CATEGORY(lcCmd)
Q_DECLARE_LOGGING_CATEGORY(lcApp)
