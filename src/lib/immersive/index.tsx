import React, { useCallback, useEffect, useState } from 'react';
import { Maximize2, Minimize2 } from 'lucide-react';

/**
 * Captain phones go full screen and stay awake during the auction (owner, 2026-12-05: "full screen
 * the bidding screen on opening it for captains").
 *
 * Browsers only allow full screen from a user gesture, so the first tap / key anywhere on the page
 * enters it (once per page load; if the captain leaves full screen, the header button brings it
 * back). iPhone Safari has no Fullscreen API for pages: there the page runs standalone when added
 * to the home screen (apple-mobile-web-app-capable in index.html). The screen wake lock keeps the
 * phone from sleeping while the page is visible.
 */

type FsDoc = Document & { webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => Promise<void> | void; webkitFullscreenEnabled?: boolean };
type FsEl = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void };

export function fullscreenSupported(doc: Document = document): boolean {
  const d = doc as FsDoc;
  return Boolean(d.fullscreenEnabled || d.webkitFullscreenEnabled);
}

export function isFullscreen(doc: Document = document): boolean {
  const d = doc as FsDoc;
  return Boolean(d.fullscreenElement || d.webkitFullscreenElement);
}

export async function enterFullscreen(doc: Document = document): Promise<boolean> {
  if (!fullscreenSupported(doc) || isFullscreen(doc)) return isFullscreen(doc);
  const el = doc.documentElement as FsEl;
  try {
    if (el.requestFullscreen) await el.requestFullscreen({ navigationUI: 'hide' });
    else await el.webkitRequestFullscreen?.();
  } catch {
    return false;
  }
  return isFullscreen(doc);
}

export async function exitFullscreen(doc: Document = document): Promise<void> {
  const d = doc as FsDoc;
  try {
    if (d.exitFullscreen) await d.exitFullscreen();
    else await d.webkitExitFullscreen?.();
  } catch {
    /* already out */
  }
}

/** Running as an installed / home-screen app (already chrome-less). */
export function isStandalone(win: Window = window): boolean {
  const nav = win.navigator as Navigator & { standalone?: boolean };
  return Boolean(nav.standalone) || Boolean(win.matchMedia?.('(display-mode: standalone)').matches) || Boolean(win.matchMedia?.('(display-mode: fullscreen)').matches);
}

/** Full screen on the first gesture, wake lock while the page is visible. */
export function useImmersive(enabled = true): void {
  const supported = typeof document !== 'undefined' && fullscreenSupported() && !isStandalone();

  // First gesture -> full screen (once).
  useEffect(() => {
    if (!enabled || !supported) return;
    let armed = true;
    const go = () => {
      if (!armed) return;
      armed = false;
      void enterFullscreen();
      remove();
    };
    const remove = () => {
      window.removeEventListener('pointerdown', go, true);
      window.removeEventListener('keydown', go, true);
    };
    window.addEventListener('pointerdown', go, true);
    window.addEventListener('keydown', go, true);
    return remove;
  }, [enabled, supported]);

  // Keep the screen awake while the page is visible.
  useEffect(() => {
    if (!enabled) return;
    const wl = (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock;
    if (!wl) return;
    let lock: { release: () => Promise<void> } | null = null;
    let gone = false;
    const acquire = async () => {
      if (document.visibilityState !== 'visible' || lock) return;
      try {
        lock = await wl.request('screen');
        if (gone) void lock.release();
        (lock as unknown as EventTarget).addEventListener?.('release', () => (lock = null));
      } catch {
        lock = null;
      }
    };
    const onVis = () => void acquire();
    void acquire();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      gone = true;
      document.removeEventListener('visibilitychange', onVis);
      void lock?.release().catch(() => undefined);
      lock = null;
    };
  }, [enabled]);
}

/** Current full-screen state and whether the page can go full screen here. */
export function useFullscreenState(): { fullscreen: boolean; supported: boolean } {
  const supported = typeof document !== 'undefined' && fullscreenSupported() && !isStandalone();
  const [fullscreen, setFullscreen] = useState(() => (typeof document !== 'undefined' ? isFullscreen() : false));
  useEffect(() => {
    const on = () => setFullscreen(isFullscreen());
    document.addEventListener('fullscreenchange', on);
    document.addEventListener('webkitfullscreenchange', on);
    return () => {
      document.removeEventListener('fullscreenchange', on);
      document.removeEventListener('webkitfullscreenchange', on);
    };
  }, []);
  return { fullscreen, supported };
}

/** Header button: enter / leave full screen (hidden where the browser cannot do it). */
export const FullscreenToggle: React.FC<{ size?: number; className?: string }> = ({ size = 28, className = '' }) => {
  const { fullscreen, supported } = useFullscreenState();
  const toggle = useCallback(() => void (fullscreen ? exitFullscreen() : enterFullscreen()), [fullscreen]);
  if (!supported) return null;
  const Icon = fullscreen ? Minimize2 : Maximize2;
  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={fullscreen}
      aria-label={fullscreen ? 'Leave full screen' : 'Full screen'}
      title={fullscreen ? 'Leave full screen' : 'Full screen'}
      data-testid="captain-fullscreen"
      className={`inline-flex items-center justify-center rounded-full text-muted hover:text-ink ${className}`}
      style={{ width: size, height: size }}
    >
      <Icon style={{ width: size * 0.55, height: size * 0.55 }} />
    </button>
  );
};
