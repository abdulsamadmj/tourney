/**
 * Playback on the console device: plain <audio> elements. They need no CORS (myinstants previews
 * play straight from their site) and are started inside the press, so autoplay rules are met.
 * Independent of the big-screen SFX toggle: the operator pressed the pad on purpose.
 */
const playing = new Set<HTMLAudioElement>();
const MAX_AT_ONCE = 8;

/** Play `url` at `volume` (0..1). Resolves false when the browser refused or the file failed. */
export function playLocal(url: string, volume = 1): Promise<boolean> {
  if (typeof Audio === 'undefined') return Promise.resolve(false);
  // Cap overlapping sounds: the oldest stops first.
  if (playing.size >= MAX_AT_ONCE) {
    const oldest = playing.values().next().value;
    if (oldest) {
      oldest.pause();
      playing.delete(oldest);
    }
  }
  const a = new Audio(url);
  a.preload = 'auto';
  a.volume = Math.min(1, Math.max(0, volume));
  playing.add(a);
  const done = () => playing.delete(a);
  a.addEventListener('ended', done, { once: true });
  a.addEventListener('error', done, { once: true });
  return a.play().then(
    () => true,
    () => {
      done();
      return false;
    },
  );
}

/** Stop everything this device is playing. */
export function stopAllLocal(): void {
  playing.forEach(a => a.pause());
  playing.clear();
}

/** One preview at a time (the library list): pressing again, or another row, stops the current one. */
let preview: { url: string; el: HTMLAudioElement } | null = null;
const previewListeners = new Set<(url: string | null) => void>();

function setPreview(next: typeof preview) {
  preview = next;
  previewListeners.forEach(fn => fn(next?.url ?? null));
}

export function togglePreview(url: string, volume = 1): void {
  if (typeof Audio === 'undefined') return;
  const same = preview?.url === url;
  if (preview) {
    preview.el.pause();
    setPreview(null);
  }
  if (same) return;
  const el = new Audio(url);
  el.volume = Math.min(1, Math.max(0, volume));
  const stop = () => {
    if (preview?.el === el) setPreview(null);
  };
  el.addEventListener('ended', stop, { once: true });
  el.addEventListener('error', stop, { once: true });
  setPreview({ url, el });
  void el.play().catch(stop);
}

export function stopPreview(): void {
  if (!preview) return;
  preview.el.pause();
  setPreview(null);
}

export function onPreviewChange(fn: (url: string | null) => void): () => void {
  previewListeners.add(fn);
  return () => {
    previewListeners.delete(fn);
  };
}
