#include "soundclipplayer.h"

#include <QAudio>
#include <QSoundEffect>
#include <QUrl>

#include "log.h"

QSoundEffect *sound_clip_player::effect(const QString &file)
{
    QSoundEffect *&e = m_effects[file];
    if (!e) {
        e = new QSoundEffect(this);
        e->setSource(QUrl::fromLocalFile(file));
    }
    return e;
}

void sound_clip_player::preload(const QStringList &files)
{
    for (const QString &f : files)
        effect(f);
}

void sound_clip_player::play(const QStringList &files, int volume_percent)
{
    stop();
    m_files = files;
    // Perceived loudness is logarithmic: convert the 0–100 setting.
    m_volume = QAudio::convertVolume(volume_percent / 100.0, QAudio::LogarithmicVolumeScale, QAudio::LinearVolumeScale);
    play_index(0);
}

void sound_clip_player::stop()
{
    ++m_run;
    if (m_playing) {
        m_playing->disconnect(this);
        m_playing->stop();
        m_playing = nullptr;
    }
    m_index = -1;
}

void sound_clip_player::play_index(int i)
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
            play_index(i + 1);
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
        qCWarning(lc_voice).noquote() << "cannot play" << m_files.at(i);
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
