#include "voicepack.h"

#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonDocument>
#include <QJsonObject>
#include <QRegularExpression>

#include "log.h"

VoiceSettings VoiceSettings::fromSettings(const QVariantMap &s)
{
    VoiceSettings v;
    v.mode = s.value(QStringLiteral("announcement.mode"), v.mode).toString();
    if (s.contains(QStringLiteral("announcement.languages")))
        v.languages = s.value(QStringLiteral("announcement.languages")).toStringList();
    v.repeat = qBound(1, s.value(QStringLiteral("announcement.repeat"), v.repeat).toInt(), 3);
    v.speakCounter = s.value(QStringLiteral("announcement.speakCounter"), v.speakCounter).toBool();
    v.volume = qBound(0, s.value(QStringLiteral("announcement.volume"), v.volume).toInt(), 100);
    return v;
}

static QHash<QString, QString> stringMap(const QJsonObject &o)
{
    QHash<QString, QString> h;
    for (auto it = o.begin(); it != o.end(); ++it)
        if (it.value().isString())
            h.insert(it.key(), it.value().toString());
    return h;
}

bool VoicePack::load(const QString &dirPath)
{
    m_langs.clear();
    m_warned.clear();
    const QDir dir(dirPath);
    m_chime = dir.exists(QStringLiteral("chime.wav")) ? dir.absoluteFilePath(QStringLiteral("chime.wav")) : QString();
    if (m_chime.isEmpty())
        qCWarning(lcVoice).noquote() << "no chime.wav in" << dirPath;

    for (const QString &lang : dir.entryList(QDir::Dirs | QDir::NoDotAndDotDot)) {
        QFile f(dir.filePath(lang + QStringLiteral("/pack.json")));
        if (!f.open(QIODevice::ReadOnly))
            continue;
        QJsonParseError err{};
        const QJsonObject pack = QJsonDocument::fromJson(f.readAll(), &err).object();
        if (err.error != QJsonParseError::NoError) {
            qCWarning(lcVoice).noquote() << f.fileName() << "is not valid JSON:" << err.errorString();
            continue;
        }
        Lang l;
        l.dir = dir.absoluteFilePath(lang);
        const QJsonObject clips = pack.value(QLatin1String("clips")).toObject();
        l.clips = stringMap(clips);
        l.letters = stringMap(clips.value(QLatin1String("letter")).toObject());
        l.numbers = stringMap(clips.value(QLatin1String("number")).toObject());
        const QJsonObject rules = pack.value(QLatin1String("numbers")).toObject();
        l.joiner = rules.value(QLatin1String("useJoiner")).toString() == QLatin1String("always");
        l.hundredsFirst = rules.value(QLatin1String("hundredsFirst")).toBool(true);
        m_langs.insert(lang, l);
    }
    qCInfo(lcVoice).noquote() << "voice pack" << dirPath << "languages:" << m_langs.keys().join(QLatin1Char(','));
    return !m_langs.isEmpty() || !m_chime.isEmpty();
}

QStringList VoicePack::numberClips(const QString &lang, int n) const
{
    const Lang l = m_langs.value(lang);
    QStringList out;
    if (n < 0)
        return out;
    if (n > 999) { // digit by digit
        for (const QChar ch : QString::number(n))
            out << QString(ch);
        return out;
    }
    const int h = n - n % 100, r = n % 100;
    if (h == 0)
        return { QString::number(r) };
    if (r == 0)
        return { QString::number(h) };
    QStringList parts{ QString::number(h), QString::number(r) };
    if (!l.hundredsFirst)
        std::swap(parts[0], parts[1]);
    if (l.joiner)
        parts.insert(1, QStringLiteral("@joiner"));
    return parts;
}

void VoicePack::append(QStringList &out, const Lang &l, const QString &file, const QString &what) const
{
    if (!file.isEmpty()) {
        const QString path = QDir(l.dir).absoluteFilePath(file);
        if (QFileInfo::exists(path)) {
            out << path;
            return;
        }
    }
    const QString key = l.dir + QLatin1Char('/') + what;
    if (!m_warned.contains(key)) {
        m_warned.insert(key);
        qCWarning(lcVoice).noquote() << "missing clip" << what << "in" << l.dir << "(skipped)";
    }
}

QStringList VoicePack::sequenceFor(const QString &ticketNumber, int counterNumber, const VoiceSettings &s) const
{
    QStringList out;
    if (s.mode == QLatin1String("none"))
        return out;
    if (!m_chime.isEmpty())
        out << m_chime;
    if (s.mode != QLatin1String("voice"))
        return out;

    static const QRegularExpression re(QStringLiteral("^([A-Za-z]*)\\s*-?\\s*(\\d*)$"));
    const auto m = re.match(ticketNumber.trimmed());
    const QString letters = m.hasMatch() ? m.captured(1).toUpper() : QString();
    const int number = m.hasMatch() && !m.captured(2).isEmpty() ? m.captured(2).toInt() : -1;

    auto addNumber = [&](const Lang &l, const QString &lang, int n) {
        for (const QString &clip : numberClips(lang, n))
            if (clip == QLatin1String("@joiner"))
                append(out, l, l.clips.value(QStringLiteral("joiner")), QStringLiteral("joiner"));
            else
                append(out, l, l.numbers.value(clip), QStringLiteral("number ") + clip);
    };

    for (int r = 0; r < s.repeat; ++r) {
        for (const QString &lang : s.languages) {
            if (!m_langs.contains(lang)) {
                const QString key = QStringLiteral("lang:") + lang;
                if (!m_warned.contains(key)) {
                    m_warned.insert(key);
                    qCWarning(lcVoice).noquote() << "no voice pack for language" << lang << "(skipped)";
                }
                continue;
            }
            const Lang &l = m_langs[lang];
            append(out, l, l.clips.value(QStringLiteral("ticket")), QStringLiteral("ticket"));
            for (const QChar ch : letters)
                append(out, l, l.letters.value(QString(ch)), QStringLiteral("letter ") + ch);
            if (number >= 0)
                addNumber(l, lang, number);
            if (s.speakCounter && counterNumber > 0) {
                append(out, l, l.clips.value(QStringLiteral("counter")), QStringLiteral("counter"));
                addNumber(l, lang, counterNumber);
            }
        }
    }
    return out;
}

QStringList VoicePack::allFiles() const
{
    QStringList out;
    if (!m_chime.isEmpty())
        out << m_chime;
    for (const Lang &l : m_langs) {
        const QDir d(l.dir);
        for (const auto *h : { &l.clips, &l.letters, &l.numbers })
            for (const QString &f : *h)
                if (QFileInfo::exists(d.absoluteFilePath(f)))
                    out << d.absoluteFilePath(f);
    }
    out.removeDuplicates();
    return out;
}
