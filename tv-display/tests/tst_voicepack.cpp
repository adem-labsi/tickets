// VoicePack: clip sequence of one call (contracts/voice-pack.md).
#include <QDir>
#include <QFileInfo>
#include <QJsonDocument>
#include <QJsonObject>
#include <QTemporaryDir>
#include <QTest>

#include "voicepack.h"

static void touch(const QString &path)
{
    QFile f(path);
    QVERIFY2(f.open(QIODevice::WriteOnly), qPrintable(path));
    f.write("RIFF");
}

// A pack with only file names that matter: content is never read here.
static void makeLang(const QDir &root, const QString &lang, bool joiner)
{
    root.mkpath(lang);
    const QDir d(root.filePath(lang));
    QJsonObject letters, numbers;
    for (const QString &l : { QStringLiteral("A"), QStringLiteral("B"), QStringLiteral("C") }) {
        letters.insert(l, l + QStringLiteral(".wav"));
        touch(d.filePath(l + QStringLiteral(".wav")));
    }
    QList<int> ns;
    for (int i = 0; i < 100; ++i)
        ns << i;
    for (int i = 100; i < 1000; i += 100)
        ns << i;
    for (int n : ns) {
        numbers.insert(QString::number(n), QStringLiteral("n%1.wav").arg(n));
        touch(d.filePath(QStringLiteral("n%1.wav").arg(n)));
    }
    for (const char *c : { "ticket", "counter", "joiner" })
        touch(d.filePath(QLatin1String(c) + QStringLiteral(".wav")));
    const QJsonObject pack{
        { QStringLiteral("lang"), lang },
        { QStringLiteral("clips"), QJsonObject{ { QStringLiteral("ticket"), QStringLiteral("ticket.wav") },
                                                { QStringLiteral("counter"), QStringLiteral("counter.wav") },
                                                { QStringLiteral("joiner"), QStringLiteral("joiner.wav") },
                                                { QStringLiteral("letter"), letters },
                                                { QStringLiteral("number"), numbers } } },
        { QStringLiteral("numbers"), QJsonObject{ { QStringLiteral("useJoiner"), joiner ? "always" : "never" },
                                                  { QStringLiteral("hundredsFirst"), true } } }
    };
    QFile f(d.filePath(QStringLiteral("pack.json")));
    QVERIFY(f.open(QIODevice::WriteOnly));
    f.write(QJsonDocument(pack).toJson());
}

static QStringList names(const QStringList &files)
{
    QStringList out;
    for (const QString &f : files)
        out << QFileInfo(f).dir().dirName() + QLatin1Char('/') + QFileInfo(f).completeBaseName();
    return out;
}

class TestVoicePack : public QObject
{
    Q_OBJECT
    QTemporaryDir tmp;
    VoicePack pack;

private slots:
    void initTestCase()
    {
        QVERIFY(tmp.isValid());
        const QDir root(tmp.path());
        touch(root.filePath(QStringLiteral("chime.wav")));
        makeLang(root, QStringLiteral("fr"), false);
        makeLang(root, QStringLiteral("ar"), true);
        QVERIFY(pack.load(tmp.path()));
        QCOMPARE(pack.languages().size(), 2);
    }

    void numberComposition_data()
    {
        QTest::addColumn<QString>("lang");
        QTest::addColumn<int>("n");
        QTest::addColumn<QStringList>("clips");
        QTest::newRow("0") << "fr" << 0 << QStringList{ "0" };
        QTest::newRow("7") << "fr" << 7 << QStringList{ "7" };
        QTest::newRow("45") << "fr" << 45 << QStringList{ "45" };
        QTest::newRow("100") << "fr" << 100 << QStringList{ "100" };
        QTest::newRow("345 fr") << "fr" << 345 << QStringList{ "300", "45" };
        QTest::newRow("345 ar") << "ar" << 345 << QStringList{ "300", "@joiner", "45" };
        QTest::newRow("900 ar") << "ar" << 900 << QStringList{ "900" };
        QTest::newRow("1200 digit by digit") << "fr" << 1200 << QStringList{ "1", "2", "0", "0" };
    }
    void numberComposition()
    {
        QFETCH(QString, lang);
        QFETCH(int, n);
        QFETCH(QStringList, clips);
        QCOMPARE(pack.numberClips(lang, n), clips);
    }

    void fullCall()
    {
        VoiceSettings s; // voice, [ar, fr], repeat 1, counter on
        const QStringList seq = names(pack.sequenceFor(QStringLiteral("A045"), 3, s));
        const QString root = QDir(tmp.path()).dirName();
        QCOMPARE(seq, (QStringList{ root + "/chime",
                                    "ar/ticket", "ar/A", "ar/n45", "ar/counter", "ar/n3",
                                    "fr/ticket", "fr/A", "fr/n45", "fr/counter", "fr/n3" }));
    }

    void languageOrderAndRepeat()
    {
        VoiceSettings s;
        s.languages = { QStringLiteral("fr"), QStringLiteral("ar") };
        s.repeat = 2;
        s.speakCounter = false;
        const QStringList seq = names(pack.sequenceFor(QStringLiteral("B7"), 3, s));
        QCOMPARE(seq.size(), 1 + 2 * 2 * 3); // chime once, then (ticket, letter, number) × 2 languages × 2
        QCOMPARE(seq.at(1), QStringLiteral("fr/ticket"));
        QCOMPARE(seq.at(4), QStringLiteral("ar/ticket"));
        QVERIFY(!seq.contains(QStringLiteral("fr/counter")));
    }

    void modes()
    {
        VoiceSettings s;
        s.mode = QStringLiteral("none");
        QVERIFY(pack.sequenceFor(QStringLiteral("A1"), 1, s).isEmpty());
        s.mode = QStringLiteral("chime");
        QCOMPARE(pack.sequenceFor(QStringLiteral("A1"), 1, s).size(), 1);
    }

    void missingClipsAreSkipped()
    {
        VoiceSettings s;
        s.languages = { QStringLiteral("fr"), QStringLiteral("en") }; // no "en" pack
        // Letter Z has no clip; the rest is still spoken.
        const QStringList seq = names(pack.sequenceFor(QStringLiteral("Z12"), 2, s));
        QVERIFY(seq.contains(QStringLiteral("fr/n12")));
        QVERIFY(!seq.join(QLatin1Char(',')).contains(QStringLiteral("en/")));
        QCOMPARE(seq.size(), 1 + 4); // chime, ticket, 12, counter, 2
    }

    void arabicJoinerInSequence()
    {
        VoiceSettings s;
        s.languages = { QStringLiteral("ar") };
        s.speakCounter = false;
        const QStringList seq = names(pack.sequenceFor(QStringLiteral("C345"), 0, s));
        QCOMPARE(seq.mid(1), (QStringList{ "ar/ticket", "ar/C", "ar/n300", "ar/joiner", "ar/n45" }));
    }

    void allFilesForPreload()
    {
        QVERIFY(pack.allFiles().size() > 200);
    }
};

QTEST_GUILESS_MAIN(TestVoicePack)
#include "tst_voicepack.moc"
