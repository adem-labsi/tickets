#pragma once
// Exponential reconnect delay: 1 s, 2 s, 4 s ... capped (30 s by default).
class Backoff
{
public:
    explicit Backoff(int minMs = 1000, int maxMs = 30000) : m_min(minMs), m_max(maxMs) {}
    int next();
    void reset() { m_attempt = 0; }
    int attempt() const { return m_attempt; }

private:
    int m_min, m_max;
    int m_attempt = 0;
};
