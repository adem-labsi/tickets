#pragma once
// Defaults of the settings whose audience includes "display", read from the
// contract's settings.json (embedded at build time as :/contracts/settings.json).
#include <QVariantMap>

namespace settings_defaults {
QVariantMap for_display();
}
