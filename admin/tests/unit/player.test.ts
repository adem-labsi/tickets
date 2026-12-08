// Sample player: clips in order, missing ones skipped, stop, failure, object URLs freed.
import { describe, expect, it } from 'vitest';
import { playClips, type AudioLike } from '../../src/lib/voice/player';

class FakeAudio implements AudioLike {
  src = '';
  played: string[] = [];
  paused = 0;
  fail = false;
  auto = true;
  onended: AudioLike['onended'] = null;
  onerror: AudioLike['onerror'] = null;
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
  const audio = new FakeAudio();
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

describe('playClips', () => {
  it('plays in order, reuses the URL of a repeated clip, skips missing files, frees URLs', async () => {
    const { audio, live, urls, files } = setup();
    const seen: number[] = [];
    const r = await playClips(files, ['a.wav', 'x.wav', 'b.wav', 'a.wav'], { createAudio: () => audio, urls, onclip: (i) => seen.push(i) }).done;
    expect(r).toBe('done');
    expect(audio.played).toEqual(['blob:0', 'blob:1', 'blob:0']);
    expect(seen).toEqual([0, 2, 3]);
    expect(live.size).toBe(0);
  });

  it('stop ends at once', async () => {
    const { audio, live, urls, files } = setup();
    audio.auto = false;
    const p = playClips(files, ['a.wav', 'b.wav'], { createAudio: () => audio, urls });
    p.stop();
    expect(await p.done).toBe('stopped');
    expect(audio.played).toEqual(['blob:0']);
    expect(audio.paused).toBeGreaterThan(0);
    expect(live.size).toBe(0);
  });

  it('a clip that cannot play fails the sample', async () => {
    const { audio, urls, files } = setup();
    audio.fail = true;
    expect(await playClips(files, ['a.wav', 'b.wav'], { createAudio: () => audio, urls }).done).toBe('failed');
  });

  it('nothing to play is done at once', async () => {
    const { audio, urls, files } = setup();
    expect(await playClips(files, [], { createAudio: () => audio, urls }).done).toBe('done');
  });
});
