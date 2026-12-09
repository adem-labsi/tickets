#pragma once
// Recorded voice clips per language, assembled into one announcement.
// Layout and rules: specs/001-tv-display/contracts/voice-pack.md
#include <QHash>
#include <QSet>
#include <QStringList>
#include <QVariantMap>

struct VoiceSettings
{
    QString mode = QStringLiteral("voice"); // none | chime | voice
    QStringList languages{ QStringLiteral("ar"), QStringLiteral("fr") };
    int repeat = 1;
    bool speakCounter = true;
    int volume = 80;

    static VoiceSettings fromSettings(const QVariantMap &s);
};

class VoicePack
{
public:
    // Loads <dir>/chime.wav and <dir>/<lang>/pack.json for every language found.
    bool load(const QString &dir);
    QStringList languages() const { return m_langs.keys(); }

    // Absolute file paths to play, in order, for one call.
    QStringList sequenceFor(const QString &ticketNumber, int counterNumber, const VoiceSettings &s) const;
    // Clip names (not files) for a number in a language, e.g. 345 → "300","45".
    QStringList numberClips(const QString &lang, int n) const;
    // Every file the pack refers to (for preloading).
    QStringList allFiles() const;

private:
    struct Lang {
        QString dir;
        QHash<QString, QString> clips;   // ticket, counter, joiner
        QHash<QString, QString> letters; // "A" → file
        QHash<QString, QString> numbers; // "45" → file
        bool joiner = false;
        bool hundredsFirst = true;
    };
    void append(QStringList &out, const Lang &l, const QString &file, const QString &what) const;

    QString m_chime;
    QHash<QString, Lang> m_langs;
    mutable QSet<QString> m_warned;
};
