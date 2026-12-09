#include "adcache.h"

#include <QCryptographicHash>
#include <QFile>
#include <QNetworkAccessManager>
#include <QNetworkReply>
#include <QRegularExpression>
#include <QTimer>

#include "log.h"

AdCache::AdCache(const QString &dir, Resolver resolve, QObject *parent)
    : QObject(parent), m_dir(dir), m_resolve(std::move(resolve)), m_nam(new QNetworkAccessManager(this))
{
    m_dir.mkpath(QStringLiteral("."));
    // Leftover .part files are kept: downloads resume from them.
}

AdCache::~AdCache()
{
    for (Job &j : m_jobs) {
        if (j.reply) {
            j.reply->disconnect(this);
            j.reply->abort();
        }
        delete j.file;
    }
}

bool AdCache::isValidSha(const QString &sha)
{
    // The name comes from the server and becomes a file name: accept only the contract's format.
    static const QRegularExpression re(QStringLiteral("^[0-9a-f]{64}$"));
    return re.match(sha).hasMatch();
}

QString AdCache::pathFor(const QString &sha) const
{
    return m_dir.absoluteFilePath(sha);
}

bool AdCache::has(const QString &sha) const
{
    return isValidSha(sha) && QFile::exists(pathFor(sha));
}

void AdCache::want(const QList<AdRef> &ads)
{
    m_wanted.clear();
    for (const AdRef &a : ads) {
        if (!isValidSha(a.sha256)) {
            qCWarning(lcAds).noquote() << "ignoring ad with invalid sha256" << a.sha256.left(80);
            continue;
        }
        m_wanted.insert(a.sha256, a);
    }
    pump();
}

void AdCache::pump()
{
    for (const AdRef &a : std::as_const(m_wanted)) {
        if (m_jobs.size() >= m_maxParallel)
            return;
        if (has(a.sha256) || m_jobs.contains(a.sha256) || m_retryTimers.contains(a.sha256))
            continue;
        startJob(a);
    }
}

void AdCache::startJob(const AdRef &ad)
{
    Job job;
    job.ad = ad;
    job.file = new QFile(partPath(ad.sha256));
    const qint64 have = job.file->exists() ? job.file->size() : 0;

    QNetworkRequest req(m_resolve(ad.url));
    req.setAttribute(QNetworkRequest::RedirectPolicyAttribute, QNetworkRequest::NoLessSafeRedirectPolicy);
    if (have > 0)
        req.setRawHeader("Range", "bytes=" + QByteArray::number(have) + '-');
    job.reply = m_nam->get(req);
    const QString sha = ad.sha256;
    connect(job.reply, &QNetworkReply::readyRead, this, [this, sha] {
        Job &j = m_jobs[sha];
        if (!j.file->isOpen()) {
            const int status = j.reply->attribute(QNetworkRequest::HttpStatusCodeAttribute).toInt();
            if (status != 200 && status != 206)
                return; // error: handled in finished
            j.appending = status == 206;
            if (!j.file->open(j.appending ? QIODevice::Append : QIODevice::WriteOnly | QIODevice::Truncate)) {
                qCWarning(lcAds).noquote() << "cannot write" << j.file->fileName() << j.file->errorString();
                j.reply->abort();
                return;
            }
        }
        if (j.file->write(j.reply->readAll()) < 0) {
            qCWarning(lcAds).noquote() << "write failed" << j.file->errorString();
            j.reply->abort();
        }
    });
    connect(job.reply, &QNetworkReply::finished, this, [this, sha] { onFinished(sha); });
    m_jobs.insert(sha, job);
    qCInfo(lcAds).noquote() << "download" << sha.left(8) << "start" << (have > 0 ? QStringLiteral("resume at %1").arg(have) : QString());
}

void AdCache::onFinished(const QString &sha)
{
    Job job = m_jobs.take(sha);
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
        scheduleRetry(sha, QStringLiteral("range not satisfiable"));
    } else if (reply->error() != QNetworkReply::NoError) {
        // Keep the .part: the next try resumes from it.
        scheduleRetry(sha, reply->errorString());
    } else if (!verify(part, sha)) {
        QFile::remove(part);
        qCWarning(lcAds).noquote() << "download" << sha.left(8) << "mismatch";
        scheduleRetry(sha, QStringLiteral("hash mismatch"));
    } else {
        QFile::remove(pathFor(sha));
        if (QFile::rename(part, pathFor(sha))) {
            m_retryDelay.remove(sha);
            qCInfo(lcAds).noquote() << "download" << sha.left(8) << "ok";
            emit ready(sha);
        } else {
            scheduleRetry(sha, QStringLiteral("rename failed"));
        }
    }
    pump();
}

void AdCache::scheduleRetry(const QString &sha, const QString &why)
{
    if (!m_wanted.contains(sha))
        return;
    const int delay = m_retryDelay.value(sha, m_retryFirst);
    m_retryDelay.insert(sha, qMin(delay * 2, m_retryMax));
    qCWarning(lcAds).noquote() << "download" << sha.left(8) << "error" << why << "- retry in" << delay << "ms";
    auto *t = new QTimer(this);
    t->setSingleShot(true);
    connect(t, &QTimer::timeout, this, [this, sha, t] {
        m_retryTimers.remove(sha);
        t->deleteLater();
        pump();
    });
    m_retryTimers.insert(sha, t);
    t->start(delay);
}

bool AdCache::verify(const QString &path, const QString &sha) const
{
    QFile f(path);
    if (!f.open(QIODevice::ReadOnly))
        return false;
    QCryptographicHash h(QCryptographicHash::Sha256);
    if (!h.addData(&f))
        return false;
    return h.result().toHex() == sha.toLatin1();
}

void AdCache::retain(const QSet<QString> &keep)
{
    for (const QString &name : m_dir.entryList(QDir::Files)) {
        const QString sha = name.endsWith(QLatin1String(".part")) ? name.chopped(5) : name;
        if (!keep.contains(sha) && !m_jobs.contains(sha)) {
            m_dir.remove(name);
            qCInfo(lcAds).noquote() << "removed unused" << sha.left(8);
        }
    }
}

void AdCache::clear()
{
    for (auto it = m_jobs.begin(); it != m_jobs.end(); ++it) {
        it->reply->disconnect(this);
        it->reply->abort();
        it->reply->deleteLater();
        delete it->file;
    }
    m_jobs.clear();
    qDeleteAll(m_retryTimers);
    m_retryTimers.clear();
    m_retryDelay.clear();
    for (const QString &name : m_dir.entryList(QDir::Files))
        m_dir.remove(name);
    qCInfo(lcAds) << "cache cleared";
    pump();
}
