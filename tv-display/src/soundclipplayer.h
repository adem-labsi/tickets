#pragma once
// Plays voice clips (WAV) one after the other with QSoundEffect.
#include <QHash>
#include <QStringList>

#include "announcer.h"

class QSoundEffect;

class sound_clip_player : public clip_player
{
    Q_OBJECT
public:
    using clip_player::clip_player;
    void preload(const QStringList &files);
    void play(const QStringList &files, int volume_percent) override;
    void stop() override;

private:
    QSoundEffect *effect(const QString &file);
    void play_index(int i);

    QHash<QString, QSoundEffect *> m_effects;
    QStringList m_files;
    QSoundEffect *m_playing = nullptr;
    qreal m_volume = 0.8;
    int m_index = -1;
    quint64 m_run = 0; // invalidates callbacks of a stopped sequence
};
