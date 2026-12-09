#include <QTest>

#include "backoff.h"

class test_backoff : public QObject
{
    Q_OBJECT
private slots:
    void sequence()
    {
        backoff b;
        QList<int> got;
        for (int i = 0; i < 8; ++i)
            got << b.next();
        QCOMPARE(got, (QList<int>{ 1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000 }));
    }
    void reset_starts_over()
    {
        backoff b;
        b.next();
        b.next();
        b.reset();
        QCOMPARE(b.next(), 1000);
    }
    void no_overflow()
    {
        backoff b;
        for (int i = 0; i < 1000; ++i)
            QVERIFY(b.next() <= 30000);
    }
};

QTEST_GUILESS_MAIN(test_backoff)
#include "tst_backoff.moc"
