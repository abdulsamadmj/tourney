/**
 * The offline demo's Malayalam commentary (scripts/narration/DEMO.md): with VITE_BACKEND=demo there
 * is no narration API, so the clip library reads a static bundle (`sync.ts --bundle`) served by the
 * SPA. Where from:
 *  - `VITE_NARRATION_DEMO_BASE` (a URL path or origin, e.g. `/narration-demo/`; `off` disables it), else
 *  - `public/narration-demo/` when vite.config.ts found `public/narration-demo/manifest.json` at
 *    startup (`__NARRATION_DEMO_DETECTED__`), else
 *  - nothing: the demo narrates in English exactly as before (no request is made).
 * Other backends never use it (the Cloudflare big screen reads the tournament's manifest from the API).
 */
import { BACKEND, type BackendKind } from '@/lib/backend';

export interface DemoNarrationInput {
  backend: BackendKind;
  /** VITE_NARRATION_DEMO_BASE */
  configured?: string | null;
  /** public/narration-demo/manifest.json existed when Vite started. */
  detected?: boolean;
  /** Vite's BASE_URL (the SPA's public path). */
  baseUrl?: string;
}

/** Base URL of the demo clip bundle (ends with '/'), or null when the demo has none / another backend. */
export function demoNarrationBase({ backend, configured, detected, baseUrl = '/' }: DemoNarrationInput): string | null {
  if (backend !== 'demo') return null;
  const c = (configured ?? '').trim();
  if (c) {
    if (/^(off|false|0|none)$/i.test(c)) return null;
    return c.endsWith('/') ? c : `${c}/`;
  }
  if (!detected) return null;
  return `${baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`}narration-demo/`;
}

const detected = typeof __NARRATION_DEMO_DETECTED__ !== 'undefined' && __NARRATION_DEMO_DETECTED__ === true;

export const DEMO_NARRATION_BASE: string | null = demoNarrationBase({
  backend: BACKEND,
  configured: import.meta.env.VITE_NARRATION_DEMO_BASE,
  detected,
  baseUrl: import.meta.env.BASE_URL,
});
