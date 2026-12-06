/**
 * Browser helpers on playwright-core (not a project dependency). It is loaded from, in order:
 * $PLAYWRIGHT_CORE (a path), a resolvable `playwright-core`, or ../shot/node_modules next to the
 * repo. Chrome itself comes from the machine (`channel: 'chrome'`), headless.
 */
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { ROOT } from './env.ts';

/* eslint-disable @typescript-eslint/no-explicit-any -- playwright-core has no types here */
export type Browser = any;
export type Context = any;
export type Page = any;
export type Locator = any;

function loadPlaywright(): { chromium: any } {
  const require = createRequire(join(ROOT, 'package.json'));
  const candidates = [process.env.PLAYWRIGHT_CORE, 'playwright-core', join(ROOT, '../shot/node_modules/playwright-core')].filter(Boolean) as string[];
  for (const c of candidates) {
    if (c.startsWith('/') && !existsSync(c)) continue;
    try {
      return require(c);
    } catch {
      // next candidate
    }
  }
  throw new Error(
    'playwright-core not found. Install it outside the repo (e.g. `npm i playwright-core` in a scratch dir) and set PLAYWRIGHT_CORE=<that dir>/node_modules/playwright-core.',
  );
}

export async function launch(): Promise<Browser> {
  return loadPlaywright().chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'],
  });
}

/** Page errors and console errors, minus expected HTTP failures (401/403/404 probes). */
export class ErrorLog {
  readonly errors: string[] = [];
  watch(page: Page, tag: string): Page {
    page.on('pageerror', (e: Error) => {
      const at = (() => {
        try {
          return new URL(page.url()).pathname;
        } catch {
          return '?';
        }
      })();
      const stack = (e.stack ?? '').split('\n').slice(1, 4).map(l => l.trim()).join(' | ');
      this.errors.push(`${tag} pageerror on ${at}: ${e.message} [${stack}]`);
    });
    page.on('console', (m: any) => {
      if (m.type() !== 'error') return;
      const text = m.text();
      if (/Failed to load resource|status of 40[0-9]|WebSocket connection|net::ERR_/.test(text)) return;
      // onnxruntime-web (the neural narrator) logs its warnings ("[W:onnxruntime:, ...]") through
      // console.error once the model loads, which depends on download timing; they are not errors.
      if (/\[W:onnxruntime:/.test(text)) return;
      this.errors.push(`${tag} console: ${text}`);
    });
    return page;
  }
}

/** A parsed realtime frame (see worker/auction/room.ts broadcast). */
export interface Frame {
  url: string;
  type?: string;
  topic?: string;
  seq?: number;
  epoch?: string;
  snapshot?: {
    tournament: { id: string; slug: string };
    auction: {
      current_player_id: string | null;
      current_bid: number;
      bid_count: number;
      status: string;
      phase?: string;
      phase_state?: { kind: string; order: string[]; turn?: number; index?: number; done?: boolean; picks?: { player_id: string; team_id: string; by: string }[] } | null;
    } | null;
    auctionPlayers: { player_id: string; status: string; final_price: number | null; winning_team_id?: string | null; allocation?: string | null; player?: { full_name: string } }[];
    teams: { id: string; name: string }[];
    bids: { tournament_id: string; amount: number; team_id: string }[];
  };
}

/** Records every realtime frame the page receives. */
export function captureFrames(page: Page): Frame[] {
  const frames: Frame[] = [];
  page.on('websocket', (ws: any) => {
    const url: string = ws.url();
    if (!url.includes('/api/realtime/')) return;
    ws.on('framereceived', (f: { payload: string | Buffer }) => {
      try {
        frames.push({ url, ...(JSON.parse(String(f.payload)) as object) });
      } catch {
        // 'pong'
      }
    });
  });
  return frames;
}

export async function waitFor<T>(what: string, fn: () => T | Promise<T>, ms = 20_000, every = 100): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  let last: unknown;
  while (Date.now() < end) {
    try {
      const v = await fn();
      if (v) return v as NonNullable<T>;
    } catch (e) {
      last = e;
    }
    await new Promise(r => setTimeout(r, every));
  }
  throw new Error(`timed out after ${ms} ms waiting for ${what}${last ? `: ${String(last)}` : ''}`);
}

/** Same-origin fetch from inside the page (uses its session cookie). */
export async function pageFetch<T = unknown>(page: Page, method: string, path: string, body?: unknown): Promise<{ status: number; body: T }> {
  return page.evaluate(
    async ({ method, path, body }: { method: string; path: string; body?: unknown }) => {
      const res = await fetch(path, {
        method,
        credentials: 'same-origin',
        headers: body === undefined ? {} : { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await res.text();
      let parsed: unknown = text;
      try {
        parsed = JSON.parse(text);
      } catch {
        // not JSON
      }
      return { status: res.status, body: parsed };
    },
    { method, path, body },
  );
}

/** Press and hold (the console's Sold / Unsold / Finish buttons need ~600 ms). */
export async function hold(page: Page, locator: Locator, ms = 900): Promise<void> {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  if (!box) throw new Error('hold: element is not visible');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(ms);
  await page.mouse.up();
}

export const pathOf = (page: Page): string => new URL(page.url()).pathname;
