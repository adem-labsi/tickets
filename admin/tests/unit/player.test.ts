// Sample player: clips in order, missing ones skipped, stop, failure, object URLs freed.
import { describe, expect, it } from 'vitest';
import { play_clips, type audio_like } from '../../src/lib/voice/player';

class fake_audio implements audio_like {
  src = '';
  played: string[] = [];
  paused = 0;
  fail = false;
  auto = true;
  onended: audio_like['onended'] = null;
  onerror: audio_like['onerror'] = null;
  play() {
    this.played.push(this.src);
    if (this.fail) return Promise.reject(new Error('NotAllowedError'));
    if (this.auto) queueMicrotask(() => this.onended?.call(undefined as never, new Event('ended')));
    return Promise.resolve();
  }
  pause() {
    this.paused++;
  }
}

function setup() {
  const audio = new fake_audio();
  const live = new Set<string>();
  let n = 0;
  const urls = {
    create: (_: Blob) => {
      const u = `blob:${n++}`;
      live.add(u);
      return u;
    },
    revoke: (u: string) => void live.delete(u),
  };
  const files = new Map([['a.wav', new Uint8Array([1])], ['b.wav', new Uint8Array([2])]]);
  return { audio, live, urls, files };
}

describe('play_clips', () => {
  it('plays in order, reuses the URL of a repeated clip, skips missing files, frees URLs', async () => {
    const { audio, live, urls, files } = setup();
    const seen: number[] = [];
    const r = await play_clips(files, ['a.wav', 'x.wav', 'b.wav', 'a.wav'], { create_audio: () => audio, urls, onclip: (i) => seen.push(i) }).done;
    expect(r).toBe('done');
    expect(audio.played).toEqual(['blob:0', 'blob:1', 'blob:0']);
    expect(seen).toEqual([0, 2, 3]);
    expect(live.size).toBe(0);
  });

  it('stop ends at once', async () => {
    const { audio, live, urls, files } = setup();
    audio.auto = false;
    const p = play_clips(files, ['a.wav', 'b.wav'], { create_audio: () => audio, urls });
    p.stop();
    expect(await p.done).toBe('stopped');
    expect(audio.played).toEqual(['blob:0']);
    expect(audio.paused).toBeGreaterThan(0);
    expect(live.size).toBe(0);
  });

  it('a clip that cannot play fails the sample', async () => {
    const { audio, urls, files } = setup();
    audio.fail = true;
    expect(await play_clips(files, ['a.wav', 'b.wav'], { create_audio: () => audio, urls }).done).toBe('failed');
  });

  it('nothing to play is done at once', async () => {
    const { audio, urls, files } = setup();
    expect(await play_clips(files, [], { create_audio: () => audio, urls }).done).toBe('done');
  });
});
