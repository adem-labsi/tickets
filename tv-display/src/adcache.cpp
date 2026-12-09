#include "adcache.h"

#include <QCryptographicHash>
#include <QFile>
#include <QNetworkAccessManager>
#include <QNetworkReply>
#include <QRegularExpression>
#include <QTimer>

#include "log.h"

ad_cache::ad_cache(const QString &dir, resolver resolve, QObject *parent)
    : QObject(parent), m_dir(dir), m_resolve(std::move(resolve)), m_nam(new QNetworkAccessManager(this))
{
    m_dir.mkpath(QStringLiteral("."));
    // Leftover .part files are kept: downloads resume from them.
}

ad_cache::~ad_cache()
{
    for (job_t &j : m_jobs) {
        if (j.reply) {
            j.reply->disconnect(this);
            j.reply->abort();
        }
        delete j.file;
    }
}

bool ad_cache::is_valid_sha(const QString &sha)
{
    // The name comes from the server and becomes a file name: accept only the contract's format.
    static const QRegularExpression re(QStringLiteral("^[0-9a-f]{64}$"));
    return re.match(sha).hasMatch();
}

QString ad_cache::path_for(const QString &sha) const
{
    return m_dir.absoluteFilePath(sha);
}

bool ad_cache::has(const QString &sha) const
{
    return is_valid_sha(sha) && QFile::exists(path_for(sha));
}

void ad_cache::want(const QList<ad_ref> &ads)
{
    m_wanted.clear();
    for (const ad_ref &a : ads) {
        if (!is_valid_sha(a.sha256)) {
            qCWarning(lc_ads).noquote() << "ignoring ad with invalid sha256" << a.sha256.left(80);
            continue;
        }
        m_wanted.insert(a.sha256, a);
    }
    pump();
}

void ad_cache::pump()
{
    for (const ad_ref &a : std::as_const(m_wanted)) {
        if (m_jobs.size() >= m_max_parallel)
            return;
        if (has(a.sha256) || m_jobs.contains(a.sha256) || m_retry_timers.contains(a.sha256))
            continue;
        start_job(a);
    }
}

void ad_cache::start_job(const ad_ref &ad)
{
    job_t job;
    job.ad = ad;
    job.file = new QFile(part_path(ad.sha256));
    const qint64 have = job.file->exists() ? job.file->size() : 0;

    QNetworkRequest req(m_resolve(ad.url));
    req.setAttribute(QNetworkRequest::RedirectPolicyAttribute, QNetworkRequest::NoLessSafeRedirectPolicy);
    if (have > 0)
        req.setRawHeader("Range", "bytes=" + QByteArray::number(have) + '-');
    job.reply = m_nam->get(req);
    const QString sha = ad.sha256;
    connect(job.reply, &QNetworkReply::readyRead, this, [this, sha] {
        job_t &j = m_jobs[sha];
        if (!j.file->isOpen()) {
            const int status = j.reply->attribute(QNetworkRequest::HttpStatusCodeAttribute).toInt();
            if (status != 200 && status != 206)
                return; // error: handled in finished
            j.appending = status == 206;
            if (!j.file->open(j.appending ? QIODevice::Append : QIODevice::WriteOnly | QIODevice::Truncate)) {
                qCWarning(lc_ads).noquote() << "cannot write" << j.file->fileName() << j.file->errorString();
                j.reply->abort();
                return;
            }
        }
        if (j.file->write(j.reply->readAll()) < 0) {
            qCWarning(lc_ads).noquote() << "write failed" << j.file->errorString();
            j.reply->abort();
        }
    });
    connect(job.reply, &QNetworkReply::finished, this, [this, sha] { on_finished(sha); });
    m_jobs.insert(sha, job);
    qCInfo(lc_ads).noquote() << "download" << sha.left(8) << "start" << (have > 0 ? QStringLiteral("resume at %1").arg(have) : QString());
}

void ad_cache::on_finished(const QString &sha)
{
    job_t job = m_jobs.take(sha);
    QNetworkReply *reply = job.reply;
    reply->deleteLater();
    if (job.file->isOpen()) {
        job.file->write(reply->readAll());
        job.file->close();
    }
    const int status = reply->attribute(QNetworkRequest::HttpStatusCodeAttribute).toInt();
    const QString part = job.file->fileName();
    delete job.file;

    if (status == 416) { // our .part is longer than the file: start over
        QFile::remove(part);
        schedule_retry(sha, QStringLiteral("range not satisfiable"));
    } else if (reply->error() != QNetworkReply::NoError) {
        // Keep the .part: the next try resumes from it.
        schedule_retry(sha, reply->errorString());
    } else if (!verify(part, sha)) {
        QFile::remove(part);
        qCWarning(lc_ads).noquote() << "download" << sha.left(8) << "mismatch";
        schedule_retry(sha, QStringLiteral("hash mismatch"));
    } else {
        QFile::remove(path_for(sha));
        if (QFile::rename(part, path_for(sha))) {
            m_retry_delay.remove(sha);
            qCInfo(lc_ads).noquote() << "download" << sha.left(8) << "ok";
            emit ready(sha);
        } else {
            schedule_retry(sha, QStringLiteral("rename failed"));
        }
    }
    pump();
}

void ad_cache::schedule_retry(const QString &sha, const QString &why)
{
    if (!m_wanted.contains(sha))
        return;
    const int delay = m_retry_delay.value(sha, m_retry_first);
    m_retry_delay.insert(sha, qMin(delay * 2, m_retry_max));
    qCWarning(lc_ads).noquote() << "download" << sha.left(8) << "error" << why << "- retry in" << delay << "ms";
    auto *t = new QTimer(this);
    t->setSingleShot(true);
    connect(t, &QTimer::timeout, this, [this, sha, t] {
        m_retry_timers.remove(sha);
        t->deleteLater();
        pump();
    });
    m_retry_timers.insert(sha, t);
    t->start(delay);
}

bool ad_cache::verify(const QString &path, const QString &sha) const
{
    QFile f(path);
    if (!f.open(QIODevice::ReadOnly))
        return false;
    QCryptographicHash h(QCryptographicHash::Sha256);
    if (!h.addData(&f))
        return false;
    return h.result().toHex() == sha.toLatin1();
}

void ad_cache::retain(const QSet<QString> &keep)
{
    for (const QString &name : m_dir.entryList(QDir::Files)) {
        const QString sha = name.endsWith(QLatin1String(".part")) ? name.chopped(5) : name;
        if (!keep.contains(sha) && !m_jobs.contains(sha)) {
            m_dir.remove(name);
            qCInfo(lc_ads).noquote() << "removed unused" << sha.left(8);
        }
    }
}

void ad_cache::clear()
{
    for (auto it = m_jobs.begin(); it != m_jobs.end(); ++it) {
        it->reply->disconnect(this);
        it->reply->abort();
        it->reply->deleteLater();
        delete it->file;
    }
    m_jobs.clear();
    qDeleteAll(m_retry_timers);
    m_retry_timers.clear();
    m_retry_delay.clear();
    for (const QString &name : m_dir.entryList(QDir::Files))
        m_dir.remove(name);
    qCInfo(lc_ads) << "cache cleared";
    pump();
}
