import { useEffect, useRef } from 'react';
import { PUBLIC_DEMO } from '@/lib/demoFlags';
import { isRoundsBusy } from './busy';

/** The main bundle path in an index.html (`/assets/index-<hash>.js`), or null. */
export function mainBundleOf(html: string): string | null {
  const m = /<script[^>]*\ssrc=["']([^"']*\/assets\/index-[\w.-]+\.js)["']/i.exec(html) ?? /\/assets\/index-[\w.-]+\.js/.exec(html);
  if (!m) return null;
  const src = m[1] ?? m[0];
  try {
    return new URL(src, 'http://x').pathname;
  } catch {
    return src;
  }
}

/** The main bundle this page loaded (from its module script tag). */
export function loadedMainBundle(doc: Document = document): string | null {
  for (const s of Array.from(doc.querySelectorAll<HTMLScriptElement>('script[type="module"][src]'))) {
    const src = s.getAttribute('src') ?? '';
    if (/\/assets\/index-[\w.-]+\.js/.test(src)) return mainBundleOf(`<script src="${src}">`);
  }
  return null;
}

export interface DeployReloadOptions {
  /** Poll interval (ms). Default 60 s. */
  everyMs?: number;
  /** Off in dev and in the public demo build (no deploys to follow). */
  enabled?: boolean;
}

/**
 * Big screen robustness (ROUNDS_AND_REVEAL.md section 4): poll `/` every 60 s; when its main
 * bundle differs from the one this page loaded, reload, but only while idle: `isIdle()` (no player
 * in the ring) and no pack opening / squad reveal animating. While a new deploy waits for idle,
 * re-check every 3 s.
 */
export function useDeployReload(isIdle: () => boolean, opts: DeployReloadOptions = {}): void {
  const idleRef = useRef(isIdle);
  idleRef.current = isIdle;
  const everyMs = opts.everyMs ?? 60_000;
  const enabled = opts.enabled ?? (!import.meta.env.DEV && !PUBLIC_DEMO);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;
    const mine = loadedMainBundle();
    if (!mine) return;
    let stopped = false;
    let timer = 0;
    let pending = false;

    const schedule = (ms: number) => {
      if (!stopped) timer = window.setTimeout(tick, ms);
    };
    const idleNow = () => {
      try {
        return idleRef.current() && !isRoundsBusy();
      } catch {
        return false;
      }
    };
    async function tick() {
      if (stopped) return;
      if (!pending) {
        try {
          const res = await fetch(`/?deploy-check=${Date.now()}`, { cache: 'no-store', credentials: 'same-origin' });
          if (res.ok) {
            const latest = mainBundleOf(await res.text());
            pending = Boolean(latest && latest !== mine);
          }
        } catch {
          /* offline: try again later */
        }
      }
      if (stopped) return;
      if (pending && idleNow()) {
        window.location.reload();
        return;
      }
      schedule(pending ? 3000 : everyMs);
    }
    schedule(everyMs);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [enabled, everyMs]);
}
