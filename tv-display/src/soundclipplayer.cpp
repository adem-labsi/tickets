#include "soundclipplayer.h"

#include <QAudio>
#include <QSoundEffect>
#include <QUrl>

#include "log.h"

QSoundEffect *SoundClipPlayer::effect(const QString &file)
{
    QSoundEffect *&e = m_effects[file];
    if (!e) {
        e = new QSoundEffect(this);
        e->setSource(QUrl::fromLocalFile(file));
    }
    return e;
}

void SoundClipPlayer::preload(const QStringList &files)
{
    for (const QString &f : files)
        effect(f);
}

void SoundClipPlayer::play(const QStringList &files, int volumePercent)
{
    stop();
    m_files = files;
    // Perceived loudness is logarithmic: convert the 0–100 setting.
    m_volume = QAudio::convertVolume(volumePercent / 100.0, QAudio::LogarithmicVolumeScale, QAudio::LinearVolumeScale);
    playIndex(0);
}

void SoundClipPlayer::stop()
{
    ++m_run;
    if (m_playing) {
        m_playing->disconnect(this);
        m_playing->stop();
        m_playing = nullptr;
    }
    m_index = -1;
}

void SoundClipPlayer::playIndex(int i)
{
    if (m_playing) {
        m_playing->disconnect(this);
        m_playing = nullptr;
    }
    if (i >= m_files.size()) {
        m_index = -1;
        emit finished();
        return;
    }
    m_index = i;
    QSoundEffect *e = effect(m_files.at(i));
    m_playing = e;
    const quint64 run = m_run;
    auto next = [this, i, run] {
        if (run == m_run)
            playIndex(i + 1);
    };
    auto go = [this, e, next] {
        connect(e, &QSoundEffect::playingChanged, this, [e, next] {
            if (!e->isPlaying())
                next();
        });
        e->setVolume(m_volume);
        e->play();
    };
    switch (e->status()) {
    case QSoundEffect::Ready:
        go();
        break;
    case QSoundEffect::Error:
        qCWarning(lcVoice).noquote() << "cannot play" << m_files.at(i);
        QMetaObject::invokeMethod(this, next, Qt::QueuedConnection);
        break;
    default: // still loading
        connect(e, &QSoundEffect::statusChanged, this, [this, e, go, next] {
            if (e->status() == QSoundEffect::Ready) {
                disconnect(e, &QSoundEffect::statusChanged, this, nullptr);
                go();
            } else if (e->status() == QSoundEffect::Error) {
                disconnect(e, &QSoundEffect::statusChanged, this, nullptr);
                next();
            }
        });
    }
}
