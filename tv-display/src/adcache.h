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

struct ad_ref
{
    QString sha256;
    QString url; // server-relative
};

class ad_cache : public QObject
{
    Q_OBJECT
public:
    using resolver = std::function<QUrl(const QString &relative)>;

    ad_cache(const QString &dir, resolver resolve, QObject *parent = nullptr);
    ~ad_cache() override;

    static bool is_valid_sha(const QString &sha);

    // The files the active and pending playlists need. Missing ones are downloaded.
    void want(const QList<ad_ref> &ads);
    bool has(const QString &sha) const;
    QString path_for(const QString &sha) const;
    // Deletes cached files not in keep (after a playlist switch).
    void retain(const QSet<QString> &keep);
    // display.command clearCache: delete everything and download again.
    void clear();

    void set_max_parallel(int n) { m_max_parallel = n; }
    void set_retry_delays(int first_ms, int max_ms) { m_retry_first = first_ms; m_retry_max = max_ms; }

signals:
    void ready(const QString &sha);

private:
    struct job_t {
        ad_ref ad;
        QNetworkReply *reply = nullptr;
        QFile *file = nullptr;
        bool appending = false;
    };
    void pump();
    void start_job(const ad_ref &ad);
    void on_finished(const QString &sha);
    void schedule_retry(const QString &sha, const QString &why);
    bool verify(const QString &part_path, const QString &sha) const;
    QString part_path(const QString &sha) const { return path_for(sha) + QStringLiteral(".part"); }

    QDir m_dir;
    resolver m_resolve;
    QNetworkAccessManager *m_nam;
    QHash<QString, ad_ref> m_wanted;
    QHash<QString, job_t> m_jobs;
    QHash<QString, int> m_retry_delay;   // sha → next delay
    QHash<QString, QTimer *> m_retry_timers;
    int m_max_parallel = 2;
    int m_retry_first = 10000;
    int m_retry_max = 600000;
};
