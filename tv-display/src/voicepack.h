#pragma once
// Recorded voice clips per language, assembled into one announcement.
// Layout and rules: specs/001-tv-display/contracts/voice-pack.md
#include <QHash>
#include <QSet>
#include <QStringList>
#include <QVariantMap>

struct voice_settings
{
    QString mode = QStringLiteral("voice"); // none | chime | voice
    QStringList languages{ QStringLiteral("ar"), QStringLiteral("fr") };
    int repeat = 1;
    bool speak_counter = true;
    int volume = 80;

    static voice_settings from_settings(const QVariantMap &s);
};

class voice_pack_t
{
public:
    // Loads <dir>/chime.wav and <dir>/<lang>/pack.json for every language found.
    bool load(const QString &dir);
    QStringList languages() const { return m_langs.keys(); }

    // Absolute file paths to play, in order, for one call.
    QStringList sequence_for(const QString &ticket_number, int counter_number, const voice_settings &s) const;
    // Clip names (not files) for a number in a language, e.g. 345 → "300","45".
    QStringList number_clips(const QString &lang, int n) const;
    // Every file the pack refers to (for preloading).
    QStringList all_files() const;

private:
    struct lang_t {
        QString dir;
        QHash<QString, QString> clips;   // ticket, counter, joiner
        QHash<QString, QString> letters; // "A" → file
        QHash<QString, QString> numbers; // "45" → file
        bool joiner = false;
        bool hundreds_first = true;
    };
    void append(QStringList &out, const lang_t &l, const QString &file, const QString &what) const;

    QString m_chime;
    QHash<QString, lang_t> m_langs;
    mutable QSet<QString> m_warned;
};
