import React, { useEffect, useRef, useState } from 'react';

export interface TurnstileProps {
  /** config.turnstile_site_key. Without one the widget renders nothing (localhost, demo). */
  siteKey: string | null;
  /** A fresh token after the challenge passes; null when it expires or errors (the widget resets). */
  onToken: (token: string | null) => void;
  /** Turnstile `action` (analytics label), e.g. 'signup'. */
  action?: string;
  className?: string;
}

/** The parts of the Turnstile browser API this component uses. */
interface TurnstileApi {
  render: (container: HTMLElement, options: Record<string, unknown>) => string | undefined;
  reset: (widgetId?: string) => void;
  remove: (widgetId?: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
/** Resets after an error before the widget gives up and asks for a reload. */
const MAX_RESETS = 3;

let loading: Promise<TurnstileApi> | null = null;

/** Follow the app theme (ThemeProvider sets `color-scheme` on <html>), not the OS setting. */
function widgetTheme(): 'light' | 'dark' | 'auto' {
  const scheme = document.documentElement.style.colorScheme || getComputedStyle(document.documentElement).colorScheme;
  if (scheme.includes('dark')) return 'dark';
  if (scheme.includes('light')) return 'light';
  return 'auto';
}

/** Adds the official script once, on first use. A failed load can be retried. */
function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (loading) return loading;
  loading = new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT_SRC;
    script.async = true;
    script.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error('Turnstile did not start')));
    script.onerror = () => {
      loading = null;
      script.remove();
      reject(new Error('Turnstile failed to load'));
    };
    document.head.appendChild(script);
  });
  return loading;
}

/**
 * Cloudflare Turnstile, explicit render. Loads https://challenges.cloudflare.com/turnstile/v0/api.js
 * on demand, renders one widget, reports tokens through `onToken`, and resets itself when a
 * token expires or the challenge errors. Renders nothing without a site key.
 *
 * Tokens are single use: after a failed submit, remount it (`key`) to get a new one.
 */
export const Turnstile: React.FC<TurnstileProps> = ({ siteKey, onToken, action, className = '' }) => {
  const box = useRef<HTMLDivElement>(null);
  const onTokenRef = useRef(onToken);
  onTokenRef.current = onToken;
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!siteKey || !box.current) return;
    const el = box.current;
    let widgetId: string | undefined;
    let api: TurnstileApi | null = null;
    let resets = 0;
    let alive = true;
    setFailed(false);

    const resetAfterProblem = () => {
      onTokenRef.current(null);
      if (!api || widgetId === undefined) return;
      if (resets >= MAX_RESETS) {
        setFailed(true);
        return;
      }
      resets += 1;
      try {
        api.reset(widgetId);
      } catch {
        setFailed(true);
      }
    };

    loadTurnstile()
      .then(t => {
        if (!alive) return;
        api = t;
        widgetId = t.render(el, {
          sitekey: siteKey,
          action,
          theme: widgetTheme(),
          size: 'flexible',
          callback: (token: string) => {
            resets = 0;
            onTokenRef.current(token);
          },
          'expired-callback': resetAfterProblem,
          'timeout-callback': resetAfterProblem,
          'error-callback': () => {
            resetAfterProblem();
            return true; // handled: no console error from the widget
          },
        });
      })
      .catch(() => {
        if (alive) setFailed(true);
      });

    return () => {
      alive = false;
      if (api && widgetId !== undefined) {
        try {
          api.remove(widgetId);
        } catch {
          // already gone
        }
      }
    };
  }, [siteKey, action]);

  if (!siteKey) return null;
  return (
    <div className={className}>
      <div ref={box} className="min-h-[65px]" />
      {failed && (
        <p role="alert" className="mt-1.5 text-xs text-bad">
          The bot check could not load. Check your connection, or reload the page.
        </p>
      )}
    </div>
  );
};

export default Turnstile;
