#pragma once
// Local copies of the ad files, keyed and verified by sha256 (research R8).
// Downloads resume with Range; a verified file is never downloaded again.
// Ads are played only from here, so they keep playing when the server is down.
#include <QDir>
#include <QHash>
#include <QObject>
#include <QSet>
#include <QUrl>
#include <functional>

class QNetworkAccessManager;
class QNetworkReply;
class QFile;
class QCryptographicHash;
class QTimer;

struct AdRef
{
    QString sha256;
    QString url; // server-relative
};

class AdCache : public QObject
{
    Q_OBJECT
public:
    using Resolver = std::function<QUrl(const QString &relative)>;

    AdCache(const QString &dir, Resolver resolve, QObject *parent = nullptr);
    ~AdCache() override;

    static bool isValidSha(const QString &sha);

    // The files the active and pending playlists need. Missing ones are downloaded.
    void want(const QList<AdRef> &ads);
    bool has(const QString &sha) const;
    QString pathFor(const QString &sha) const;
    // Deletes cached files not in keep (after a playlist switch).
    void retain(const QSet<QString> &keep);
    // display.command clearCache: delete everything and download again.
    void clear();

    void setMaxParallel(int n) { m_maxParallel = n; }
    void setRetryDelays(int firstMs, int maxMs) { m_retryFirst = firstMs; m_retryMax = maxMs; }

signals:
    void ready(const QString &sha);

private:
    struct Job {
        AdRef ad;
        QNetworkReply *reply = nullptr;
        QFile *file = nullptr;
        bool appending = false;
    };
    void pump();
    void startJob(const AdRef &ad);
    void onFinished(const QString &sha);
    void scheduleRetry(const QString &sha, const QString &why);
    bool verify(const QString &partPath, const QString &sha) const;
    QString partPath(const QString &sha) const { return pathFor(sha) + QStringLiteral(".part"); }

    QDir m_dir;
    Resolver m_resolve;
    QNetworkAccessManager *m_nam;
    QHash<QString, AdRef> m_wanted;
    QHash<QString, Job> m_jobs;
    QHash<QString, int> m_retryDelay;   // sha → next delay
    QHash<QString, QTimer *> m_retryTimers;
    int m_maxParallel = 2;
    int m_retryFirst = 10000;
    int m_retryMax = 600000;
};
