// Plays clips one after another in the browser (research R14): each clip becomes an object URL
// played by one audio element; `stop()` ends it at once. Object URLs are freed when it ends.

/** The part of `HTMLAudioElement` the player uses (injectable for tests). */
export interface AudioLike {
  src: string;
  onended: ((this: never, ev: Event) => unknown) | null;
  onerror: ((this: never, ev: Event | string) => unknown) | null;
  play(): Promise<void>;
  pause(): void;
}

export type PlayResult = 'done' | 'stopped' | 'failed';

export interface Playing {
  /** Resolves when the last clip ended, `stop()` was called, or a clip could not play. */
  done: Promise<PlayResult>;
  stop(): void;
}

export interface PlayOptions {
  /** Called with the index of the clip about to play. */
  onclip?: (index: number) => void;
  createAudio?: () => AudioLike;
  /** Defaults to `URL.createObjectURL` / `URL.revokeObjectURL`. */
  urls?: { create(blob: Blob): string; revoke(url: string): void };
}

/** Play `clips` (names in `files`) in order. A clip absent from `files` is skipped. */
export function playClips(files: ReadonlyMap<string, Uint8Array>, clips: readonly string[], opts: PlayOptions = {}): Playing {
  const urls = opts.urls ?? { create: (b: Blob) => URL.createObjectURL(b), revoke: (u: string) => URL.revokeObjectURL(u) };
  const audio = (opts.createAudio ?? (() => new Audio()))();
  const made = new Map<string, string>();
  const urlOf = (name: string) => {
    let u = made.get(name);
    if (!u) made.set(name, (u = urls.create(new Blob([files.get(name)! as Uint8Array<ArrayBuffer>], { type: 'audio/wav' }))));
    return u;
  };
  const queue = clips.map((name, index) => ({ name, index })).filter((c) => files.has(c.name));

  let finish: (r: PlayResult) => void = () => {};
  let finished = false;
  const done = new Promise<PlayResult>((resolve) => {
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
    audio.src = urlOf(clip.name);
    audio.play().catch(() => finish('failed'));
  };
  audio.onended = () => next();
  audio.onerror = () => finish('failed');
  next();

  return { done, stop: () => finish('stopped') };
}
