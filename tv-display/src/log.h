#pragma once
// Logging categories. The message texts are stable: the old tests/mock-integration.sh (removed)
// greps them (see specs/001-tv-display/contracts/config.md).
#include <QLoggingCategory>

Q_DECLARE_LOGGING_CATEGORY(lc_net)
Q_DECLARE_LOGGING_CATEGORY(lc_state)
Q_DECLARE_LOGGING_CATEGORY(lc_voice)
Q_DECLARE_LOGGING_CATEGORY(lc_ads)
Q_DECLARE_LOGGING_CATEGORY(lc_cmd)
Q_DECLARE_LOGGING_CATEGORY(lc_app)
