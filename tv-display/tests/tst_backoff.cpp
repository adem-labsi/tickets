#include <QTest>

#include "backoff.h"

class TestBackoff : public QObject
{
    Q_OBJECT
private slots:
    void sequence()
    {
        Backoff b;
        QList<int> got;
        for (int i = 0; i < 8; ++i)
            got << b.next();
        QCOMPARE(got, (QList<int>{ 1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000 }));
    }
    void resetStartsOver()
    {
        Backoff b;
        b.next();
        b.next();
        b.reset();
        QCOMPARE(b.next(), 1000);
    }
    void noOverflow()
    {
        Backoff b;
        for (int i = 0; i < 1000; ++i)
            QVERIFY(b.next() <= 30000);
    }
};

QTEST_GUILESS_MAIN(TestBackoff)
#include "tst_backoff.moc"
