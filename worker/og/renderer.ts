/**
 * OgRenderer: the one Durable Object (a single instance, `getByName('global')`) that draws link
 * preview images on the server with Cloudflare Browser Run (docs/design/LINK_PREVIEWS.md,
 * "Server rendering"). Being one object makes it the lock: identical renders share one promise
 * (InFlight), every render goes through one browser session at a time (a tab per card), and the
 * daily browser-time budget is counted in one place (its storage).
 *
 *   render(job, purpose, deadline)  draw one card from its HTML (src/lib/og/cardHtml.ts) unless the
 *        stored object already has that input hash; store it in R2 (og/<id>/<kind>.png, metadata
 *        `inputs` = the hash) and in extra_settings.og[kind]. Used by the image route on a miss.
 *   prewarm(id, origin, kinds)      after a write: queue the tournament, an alarm 5 s later draws
 *        whatever is stale then (a burst of edits is drawn once, from the final data).
 *   refresh(id, origin, force)      Settings > "Refresh link previews": draw now and wait.
 *   cron(origin)                    the 30-minute Cron Trigger: stale kinds of recently changed
 *        public tournaments, CRON_MAX_IMAGES per run.
 *
 * Browser use (Workers Free: 10 min a day, 1 new browser per 20 s, 3 concurrent): one browser at a
 * time, reused (an open session of ours without a client is connected to instead of launching),
 * kept open LINGER_MS after the last tab (crawlers ask for several images at once) and closed with
 * browser.close() (an alarm batch closes it at once). A launch waits for the 20 s interval when
 * the deadline allows, else the request gets the fallback. Each purpose may spend only its share of
 * the day (policy.ts BUDGET_SHARE); a 429 "time limit" marks the day exhausted.
 *
 * Tests: OG_RENDER_MOCK (a loopback URL, worker/__tests__/http/fakeRenderer.ts) stands in for
 * Browser Run: the card HTML is POSTed there and the answer is the image (or a 429 / 500).
 */
import { DurableObject } from 'cloudflare:workers';
import puppeteer from '@cloudflare/puppeteer';
import {
  OG_CONTENT_TYPES,
  OG_H,
  OG_KINDS,
  OG_MAX_BYTES,
  OG_SETTINGS_KEY,
  OG_TARGET_BYTES,
  OG_W,
  ogObjectKey,
  sniffOgImage,
  type OgImageType,
  type OgKind,
} from '../../src/lib/og/contract';
import { cardHtmlOf } from './card';
import { loadOgFacts, ogKindStates, ogWrappedSummary, type OgFacts } from './facts';
import {
  BACKGROUND_DEADLINE_MS,
  CRON_MAX_IMAGES,
  CRON_SCAN_LIMIT,
  DAILY_BROWSER_MS,
  InFlight,
  LINGER_MS,
  PREWARM_DEBOUNCE_MS,
  budgetAllows,
  budgetDay,
  canWaitForLaunch,
  classifyRenderError,
  cronBatch,
  launchWaitMs,
  mergePendingKinds,
  quotaRetryAt,
  renderKey,
  type CronCandidate,
  type RenderFailure,
  type RenderPurpose,
} from './policy';

export interface OgRenderJob {
  tournamentId: string;
  /** The effective kind (facts.ts ogKindState). */
  kind: OgKind;
  /** Input hash of what `html` shows. */
  hash: string;
  html: string;
  /** extra_settings.og.wrapped.summary (wrapped only). */
  summary: string | null;
  /** Draw even if the stored object has this hash (the manual refresh). */
  force?: boolean;
}

export type OgRenderResult =
  | { ok: true; bytes: Uint8Array; type: OgImageType; sha1: string; source: 'rendered' | 'stored' }
  | { ok: false; reason: RenderFailure; message?: string };

export interface OgUsage {
  day: string;
  usedMs: number;
  budgetMs: number;
  exhausted: boolean;
  renders: number;
}

export interface OgRefreshResult {
  kind: OgKind;
  ok: boolean;
  source?: 'rendered' | 'stored';
  reason?: RenderFailure;
}

interface Shot {
  bytes: Uint8Array;
  type: OgImageType;
}

interface ShotSession {
  readonly startedAt: number;
  shot(html: string, deadline: number, label: string): Promise<Shot>;
  close(): Promise<void>;
}

interface Pending {
  origin: string;
  /** null: every kind. */
  kinds: OgKind[] | null;
}

class RenderError extends Error {}

interface Budget {
  day: string;
  /** Browser time used today (sessions open to close), ms. */
  usedMs: number;
  /** After a 429 "time limit": no launch before this time (ms). */
  exhaustedUntil: number | null;
  renders: number;
}

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const EXTRA_SETTINGS_MAX_CHARS = 16_000;

/** The test renderer's base URL: OG_RENDER_MOCK, honoured only when it points at this machine. */
export function ogRenderMock(env: Env): string | null {
  const raw = (env.OG_RENDER_MOCK ?? '').trim();
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost') ? raw.replace(/\/+$/, '') : null;
  } catch {
    return null;
  }
}

export class OgRenderer extends DurableObject<Env> {
  private readonly inflight = new InFlight<OgRenderResult>();
  private session: Promise<ShotSession> | null = null;
  private users = 0;
  private lingerTimer: ReturnType<typeof setTimeout> | null = null;
  private lastLaunchAt: number | null = null;

  /* ---------------------------------------------------------------------------- public (RPC) */

  async render(job: OgRenderJob, purpose: RenderPurpose, deadline: number): Promise<OgRenderResult> {
    const key = renderKey(job.tournamentId, job.kind, job.hash) + (job.force ? ':force' : '');
    return this.inflight.run(key, () => this.draw(job, purpose, deadline));
  }

  async prewarm(tournamentId: string, origin: string, kinds: OgKind[] | null): Promise<void> {
    const pending = ((await this.ctx.storage.get<Record<string, Pending>>('pending')) ?? {}) as Record<string, Pending>;
    pending[tournamentId] = { origin, kinds: mergePendingKinds(pending[tournamentId]?.kinds, kinds) };
    await this.ctx.storage.put('pending', pending);
    await this.alarmIn(PREWARM_DEBOUNCE_MS);
  }

  async cron(origin: string): Promise<void> {
    await this.ctx.storage.put('cron', { origin });
    await this.alarmIn(0);
  }

  async refresh(tournamentId: string, origin: string, force: boolean): Promise<OgRefreshResult[]> {
    try {
      return await this.warm(tournamentId, origin, null, 'refresh', force);
    } finally {
      this.closeWhenIdle(0);
    }
  }

  async usage(): Promise<OgUsage> {
    const b = await this.budget();
    return { day: b.day, usedMs: b.usedMs, budgetMs: DAILY_BROWSER_MS, exhausted: this.exhausted(b), renders: b.renders };
  }

  /** Pre-warm queue and cron run (alarms run one at a time). */
  async alarm(): Promise<void> {
    const pending = ((await this.ctx.storage.get<Record<string, Pending>>('pending')) ?? {}) as Record<string, Pending>;
    const cron = await this.ctx.storage.get<{ origin: string }>('cron');
    await this.ctx.storage.delete(['pending', 'cron']);
    try {
      for (const [id, p] of Object.entries(pending)) {
        await this.warm(id, p.origin, p.kinds, 'prewarm', false).catch(e => this.log('og_prewarm_error', { id, error: String(e) }));
      }
      if (cron) await this.runCron(cron.origin).catch(e => this.log('og_cron_error', { error: String(e) }));
    } finally {
      this.closeWhenIdle(0);
    }
  }

  /* ---------------------------------------------------------------------------- work */

  /** Draws the stale (or, forced, every) kind of a tournament, one after another in one browser. */
  private async warm(tournamentId: string, origin: string, kinds: OgKind[] | null, purpose: RenderPurpose, force: boolean): Promise<OgRefreshResult[]> {
    const facts = await loadOgFacts(this.env.DB, { id: tournamentId }, { wrapped: true });
    if (!facts?.visible) return []; // private, disabled or gone: never drawn
    const jobs = await this.jobsFor(facts, origin, kinds, force);
    const out: OgRefreshResult[] = [];
    for (const job of jobs) {
      const r = await this.render(job, purpose, Date.now() + BACKGROUND_DEADLINE_MS);
      out.push(r.ok ? { kind: job.kind, ok: true, source: r.source } : { kind: job.kind, ok: false, reason: r.reason });
      if (!r.ok && (r.reason === 'quota' || r.reason === 'budget')) break;
    }
    return out;
  }

  /** The render jobs of a tournament: each effective kind once, stale ones only unless forced. */
  private async jobsFor(facts: OgFacts, origin: string, kinds: OgKind[] | null, force: boolean): Promise<OgRenderJob[]> {
    const states = ogKindStates(facts);
    const wanted = new Map<OgKind, string>();
    for (const kind of OG_KINDS) {
      if (kinds && !kinds.includes(kind)) continue;
      wanted.set(states[kind].effective, states[kind].hash);
    }
    const jobs: OgRenderJob[] = [];
    for (const kind of OG_KINDS) {
      const hash = wanted.get(kind);
      if (!hash) continue;
      if (!force) {
        const head = await this.env.MEDIA.head(ogObjectKey(facts.row.id, kind));
        if (head?.customMetadata?.inputs === hash) continue;
      }
      jobs.push({
        tournamentId: facts.row.id,
        kind,
        hash,
        html: cardHtmlOf(facts, kind, origin),
        summary: kind === 'wrapped' ? ogWrappedSummary(facts) : null,
        force,
      });
    }
    return jobs;
  }

  /** Cron: recently changed public tournaments, until CRON_MAX_IMAGES stale images are found. */
  private async runCron(origin: string): Promise<void> {
    const b = await this.budget();
    if (!budgetAllows('cron', b.usedMs, this.exhausted(b))) {
      this.log('og_cron_skipped', { usedMs: b.usedMs });
      return;
    }
    const { results } = await this.env.DB.prepare(
      `SELECT t.id FROM tournaments t LEFT JOIN auctions a ON a.tournament_id = t.id
        WHERE t.is_public = 1 AND t.disabled_at IS NULL
        ORDER BY max(COALESCE(t.updated_at, ''), COALESCE(a.updated_at, '')) DESC
        LIMIT ?1`,
    )
      .bind(CRON_SCAN_LIMIT)
      .all<{ id: string }>();
    const candidates: CronCandidate[] = [];
    const jobsById = new Map<string, OgRenderJob[]>();
    let found = 0;
    for (const { id } of results) {
      if (found >= CRON_MAX_IMAGES) break;
      const facts = await loadOgFacts(this.env.DB, { id }, { wrapped: true });
      if (!facts?.visible) continue;
      const jobs = await this.jobsFor(facts, origin, null, false);
      if (!jobs.length) continue;
      candidates.push({ tournamentId: id, stale: jobs.map(j => j.kind) });
      jobsById.set(id, jobs);
      found += jobs.length;
    }
    let drawn = 0;
    for (const { tournamentId, kinds } of cronBatch(candidates, CRON_MAX_IMAGES)) {
      for (const job of jobsById.get(tournamentId)!.filter(j => kinds.includes(j.kind))) {
        const r = await this.render(job, 'cron', Date.now() + BACKGROUND_DEADLINE_MS);
        if (r.ok) drawn++;
        else if (r.reason === 'quota' || r.reason === 'budget') return this.log('og_cron_stopped', { reason: r.reason, drawn });
      }
    }
    this.log('og_cron', { scanned: results.length, stale: found, drawn });
  }

  private async draw(job: OgRenderJob, purpose: RenderPurpose, deadline: number): Promise<OgRenderResult> {
    const key = ogObjectKey(job.tournamentId, job.kind);
    if (!job.force) {
      const existing = await this.env.MEDIA.get(key);
      if (existing && existing.customMetadata?.inputs === job.hash) {
        const bytes = new Uint8Array(await existing.arrayBuffer());
        const type: OgImageType = existing.httpMetadata?.contentType === OG_CONTENT_TYPES.jpeg ? 'jpeg' : 'png';
        return { ok: true, bytes, type, sha1: existing.customMetadata?.hash ?? hex(await crypto.subtle.digest('SHA-1', bytes)), source: 'stored' };
      }
      await existing?.body.cancel().catch(() => undefined);
    }
    const budget = await this.budget();
    const exhausted = this.exhausted(budget);
    if (!budgetAllows(purpose, budget.usedMs, exhausted)) return { ok: false, reason: exhausted ? 'quota' : 'budget' };

    let shot: Shot;
    const t0 = Date.now();
    let tShot = t0;
    try {
      const session = await this.acquire(deadline);
      tShot = Date.now();
      try {
        shot = await session.shot(job.html, deadline, `${job.tournamentId}:${job.kind}:${job.hash}`);
      } finally {
        this.release();
      }
    } catch (e) {
      const reason = classifyRenderError(e);
      if (reason === 'quota') await this.markExhausted();
      this.log('og_render_failed', { id: job.tournamentId, kind: job.kind, purpose, reason, error: e instanceof Error ? e.message : String(e) });
      return { ok: false, reason, message: e instanceof Error ? e.message : String(e) };
    }

    const img = sniffOgImage(shot.bytes);
    if (!img || img.width !== OG_W || img.height !== OG_H || shot.bytes.byteLength > OG_MAX_BYTES) {
      this.log('og_render_bad_image', { id: job.tournamentId, kind: job.kind, bytes: shot.bytes.byteLength, img });
      return { ok: false, reason: 'failed', message: 'The rendered image is not a 1200x630 PNG / JPEG within the size limit.' };
    }
    const sha1 = hex(await crypto.subtle.digest('SHA-1', shot.bytes));
    const at = new Date().toISOString();
    await this.env.MEDIA.put(key, shot.bytes, {
      httpMetadata: { contentType: OG_CONTENT_TYPES[img.type], cacheControl: 'public, max-age=300' },
      customMetadata: { inputs: job.hash, hash: sha1, kind: job.kind, type: img.type, source: 'server', renderedAt: at, purpose },
    });
    // extra_settings.og[kind]: what the pages read for og:image:type (and the client for "updated ... ago").
    const patch = { [OG_SETTINGS_KEY]: { [job.kind]: { hash: sha1, inputs: job.hash, at, type: img.type, summary: job.kind === 'wrapped' ? job.summary : null } } };
    await this.env.DB.prepare(
      `UPDATE tournament_settings SET extra_settings = json_patch(COALESCE(extra_settings, '{}'), ?1)
        WHERE tournament_id = ?2 AND length(json_patch(COALESCE(extra_settings, '{}'), ?1)) <= ?3`,
    )
      .bind(JSON.stringify(patch), job.tournamentId, EXTRA_SETTINGS_MAX_CHARS)
      .run()
      .catch(e => this.log('og_settings_write_failed', { id: job.tournamentId, error: String(e) }));
    await this.countRender();
    this.log('og_rendered', { id: job.tournamentId, kind: job.kind, purpose, type: img.type, bytes: shot.bytes.byteLength, browserWaitMs: tShot - t0, shotMs: Date.now() - tShot });
    return { ok: true, bytes: shot.bytes, type: img.type, sha1, source: 'rendered' };
  }

  /* ---------------------------------------------------------------------------- browser */

  private async acquire(deadline: number): Promise<ShotSession> {
    this.users++;
    if (this.lingerTimer) clearTimeout(this.lingerTimer);
    this.lingerTimer = null;
    try {
      if (!this.session) {
        const p = this.open(deadline);
        this.session = p;
        p.catch(() => {
          if (this.session === p) this.session = null;
        });
      }
      return await this.session;
    } catch (e) {
      this.users--;
      throw e;
    }
  }

  private release(): void {
    this.users = Math.max(0, this.users - 1);
    if (this.users === 0) this.closeWhenIdle(LINGER_MS);
  }

  private closeWhenIdle(afterMs: number): void {
    if (this.users > 0 || !this.session) return;
    if (this.lingerTimer) clearTimeout(this.lingerTimer);
    const close = async () => {
      this.lingerTimer = null;
      if (this.users > 0 || !this.session) return;
      const p = this.session;
      this.session = null;
      const s = await p.catch(() => null);
      if (!s) return;
      await s.close().catch(() => undefined);
      const ms = Date.now() - s.startedAt;
      await this.addUsage(ms);
      this.log('og_browser_closed', { sessionMs: ms });
    };
    if (afterMs <= 0) {
      this.lingerTimer = null;
      this.ctx.waitUntil(close());
    } else {
      this.lingerTimer = setTimeout(() => void close(), afterMs);
    }
  }

  private async open(deadline: number): Promise<ShotSession> {
    const mock = ogRenderMock(this.env);
    if (mock) return mockSession(mock, deadline);
    if (!this.env.BROWSER) throw new RenderError('Browser Run is not bound (BROWSER)');
    const startedAt = Date.now();
    // An open session of ours that no client holds (e.g. a render cut short): connect instead of launching.
    try {
      const free = (await puppeteer.sessions(this.env.BROWSER)).find(s => !s.connectionId);
      if (free) {
        const browser = await puppeteer.connect(this.env.BROWSER, free.sessionId);
        return browserSession(browser, startedAt);
      }
    } catch {
      // listing or connecting failed: launch
    }
    let apiWait: number | null = null;
    try {
      const limits = await puppeteer.limits(this.env.BROWSER);
      apiWait = limits.allowedBrowserAcquisitions > 0 ? 0 : limits.timeUntilNextAllowedBrowserAcquisition;
    } catch {
      apiWait = null;
    }
    const wait = launchWaitMs(Date.now(), this.lastLaunchAt, apiWait);
    if (wait > 0) {
      if (!canWaitForLaunch(wait, Date.now(), deadline)) throw new RenderError(`429 rate limit: next browser in ${wait} ms`);
      await sleep(wait);
    }
    this.lastLaunchAt = Date.now();
    const browser = await puppeteer.launch(this.env.BROWSER);
    // Browser time is counted from the launch request.
    return browserSession(browser, this.lastLaunchAt);
  }

  /* ---------------------------------------------------------------------------- budget */

  private async budget(): Promise<Budget> {
    const day = budgetDay(Date.now());
    const b = await this.ctx.storage.get<Budget>('budget');
    return b && b.day === day ? b : { day, usedMs: 0, exhaustedUntil: null, renders: 0 };
  }

  private exhausted(b: Budget): boolean {
    return b.exhaustedUntil !== null && Date.now() < b.exhaustedUntil;
  }

  private async addUsage(ms: number): Promise<void> {
    const b = await this.budget();
    await this.ctx.storage.put('budget', { ...b, usedMs: b.usedMs + Math.max(0, ms) });
  }

  private async countRender(): Promise<void> {
    const b = await this.budget();
    await this.ctx.storage.put('budget', { ...b, renders: b.renders + 1 });
  }

  private async markExhausted(): Promise<void> {
    const b = await this.budget();
    await this.ctx.storage.put('budget', { ...b, exhaustedUntil: quotaRetryAt(Date.now(), !!ogRenderMock(this.env)) });
  }

  private async alarmIn(ms: number): Promise<void> {
    const at = Date.now() + ms;
    const current = await this.ctx.storage.getAlarm();
    if (current === null || current > at) await this.ctx.storage.setAlarm(at);
  }

  private log(event: string, data: Record<string, unknown>): void {
    console.log(JSON.stringify({ event, ...data }));
  }
}

/* ------------------------------------------------------------------------------ sessions */

type Browser = Awaited<ReturnType<typeof puppeteer.launch>>;

function browserSession(browser: Browser, startedAt: number): ShotSession {
  return {
    startedAt,
    async shot(html, deadline) {
      const left = () => Math.max(1_000, deadline - Date.now());
      const page = await browser.newPage();
      try {
        await page.setViewport({ width: OG_W, height: OG_H, deviceScaleFactor: 1 });
        // 'load': the font stylesheets and the images have loaded (or failed); then the card's own
        // script waits for the fonts, fits the names and sets __ogReady.
        await page.setContent(html, { waitUntil: 'load', timeout: left() });
        await page.waitForFunction('window.__ogReady === true', { timeout: left(), polling: 50 });
        const png = await page.screenshot({ type: 'png', captureBeyondViewport: false });
        if (png.byteLength <= OG_TARGET_BYTES) return { bytes: png, type: 'png' };
        for (const quality of [88, 80, 70]) {
          const jpeg = await page.screenshot({ type: 'jpeg', quality, captureBeyondViewport: false });
          if (jpeg.byteLength <= OG_TARGET_BYTES || (quality === 70 && jpeg.byteLength <= OG_MAX_BYTES)) return { bytes: jpeg, type: 'jpeg' };
        }
        throw new RenderError('The card image is too large.');
      } finally {
        await page.close().catch(() => undefined);
      }
    },
    async close() {
      await browser.close();
    },
  };
}

/** Test stand-in for Browser Run (OG_RENDER_MOCK): POST /open, /render (the HTML), /close. */
async function mockSession(base: string, deadline: number): Promise<ShotSession> {
  const startedAt = Date.now();
  const open = await fetch(`${base}/open`, { method: 'POST', signal: AbortSignal.timeout(Math.max(500, deadline - Date.now())) });
  if (!open.ok) throw new RenderError(`${open.status} ${await open.text()}`);
  return {
    startedAt,
    async shot(html, dl, label) {
      const res = await fetch(`${base}/render`, {
        method: 'POST',
        headers: { 'content-type': 'text/html; charset=utf-8', 'x-og-job': label },
        body: html,
        signal: AbortSignal.timeout(Math.max(500, dl - Date.now())),
      });
      if (!res.ok) throw new RenderError(`${res.status} ${await res.text()}`);
      return { bytes: new Uint8Array(await res.arrayBuffer()), type: res.headers.get('content-type') === 'image/jpeg' ? 'jpeg' : 'png' };
    },
    async close() {
      await fetch(`${base}/close`, { method: 'POST' }).then(r => r.body?.cancel());
    },
  };
}
