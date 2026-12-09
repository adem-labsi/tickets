// Plays clips one after another in the browser (research R14): each clip becomes an object URL
// played by one audio element; `stop()` ends it at once. Object URLs are freed when it ends.

/** The part of `HTMLAudioElement` the player uses (injectable for tests). */
export interface audio_like {
  src: string;
  onended: ((this: never, ev: Event) => unknown) | null;
  onerror: ((this: never, ev: Event | string) => unknown) | null;
  play(): Promise<void>;
  pause(): void;
}

export type play_result = 'done' | 'stopped' | 'failed';

export interface playing_t {
  /** Resolves when the last clip ended, `stop()` was called, or a clip could not play. */
  done: Promise<play_result>;
  stop(): void;
}

export interface play_options {
  /** Called with the index of the clip about to play. */
  onclip?: (index: number) => void;
  create_audio?: () => audio_like;
  /** Defaults to `URL.createObjectURL` / `URL.revokeObjectURL`. */
  urls?: { create(blob: Blob): string; revoke(url: string): void };
}

/** Play `clips` (names in `files`) in order. A clip absent from `files` is skipped. */
export function play_clips(files: ReadonlyMap<string, Uint8Array>, clips: readonly string[], opts: play_options = {}): playing_t {
  const urls = opts.urls ?? { create: (b: Blob) => URL.createObjectURL(b), revoke: (u: string) => URL.revokeObjectURL(u) };
  const audio = (opts.create_audio ?? (() => new Audio()))();
  const made = new Map<string, string>();
  const url_of = (name: string) => {
    let u = made.get(name);
    if (!u) made.set(name, (u = urls.create(new Blob([files.get(name)! as Uint8Array<ArrayBuffer>], { type: 'audio/wav' }))));
    return u;
  };
  const queue = clips.map((name, index) => ({ name, index })).filter((c) => files.has(c.name));

  let finish: (r: play_result) => void = () => {};
  let finished = false;
  const done = new Promise<play_result>((resolve) => {
    finish = (r) => {
      if (finished) return;
      finished = true;
      audio.onended = null;
      audio.onerror = null;
      audio.pause();
      for (const u of made.values()) urls.revoke(u);
      resolve(r);
    };
  });

  let i = 0;
  const next = () => {
    if (finished) return;
    const clip = queue[i++];
    if (!clip) return finish('done');
    opts.onclip?.(clip.index);
    audio.src = url_of(clip.name);
    audio.play().catch(() => finish('failed'));
  };
  audio.onended = () => next();
  audio.onerror = () => finish('failed');
  next();

  return { done, stop: () => finish('stopped') };
}
