#pragma once
// Exponential reconnect delay: 1 s, 2 s, 4 s ... capped (30 s by default).
class backoff
{
public:
    explicit backoff(int min_ms = 1000, int max_ms = 30000) : m_min(min_ms), m_max(max_ms) {}
    int next();
    void reset() { m_attempt = 0; }
    int attempt() const { return m_attempt; }

private:
    int m_min, m_max;
    int m_attempt = 0;
};
