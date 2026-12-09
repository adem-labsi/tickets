#include "backoff.h"

#include <algorithm>

int backoff::next()
{
    const int shift = std::min(m_attempt, 20); // no overflow
    const long long delay = static_cast<long long>(m_min) << shift;
    ++m_attempt;
    return static_cast<int>(std::min<long long>(delay, m_max));
}
