/**
 * Automatic refresh of a tournament's link preview images (docs/design/LINK_PREVIEWS.md WP2).
 *
 * Runs only in the browser of the tournament's owner / co-admins (the callers check the role; the
 * upload checks it again) on the Cloudflare backend. For each kind it hashes the card's inputs
 * (src/lib/og/inputs.ts) and, when the stored `extra_settings.og[kind].inputs` differs or is
 * missing, draws the card (render.ts) and uploads it (PUT /api/tournaments/:id/og/:kind): in the
 * background, one image at a time across every tournament, in idle time while the tab is visible,
 * silently, and never more than once per kind per tournament per minute (OG_MIN_INTERVAL_MS).
 * Private tournaments are skipped unless forced (their images are never served).
 *
 * Callers: useOgAutoRefresh (admin pages, the auction console), the dashboard, and the manual
 * "Refresh link previews" action in Settings (OgPreviewsPanel, `force`).
 */
import { BACKEND } from '@/lib/backend';
import { api } from '@/lib/cloudflare/api';
import { dataService } from '@/lib/supabase/dataService';
import { defaultExperience } from '@/features/auction/experiences/registry';
import { tournamentThemeOf } from '@/lib/tournament/theme';
import { OG_KINDS, ogOfSettings, type OgEntry, type OgKind, type OgMap } from '@/lib/og/contract';
import { ogCardDataOf, ogInputsHash, ogRetryDelay, staleOgKinds, wrappedSummaryOf, type OgCardData } from '@/lib/og/inputs';
import type { WrappedStats } from '@/features/auction/wrapped/contract';

/** Uploads need the Worker; the demo and Supabase backends only preview the cards. */
export const ogUploadsAvailable = BACKEND === 'cloudflare';

export interface OgSource {
  tournamentId: string;
  slug: string;
  isPublic: boolean;
  theme: string;
  data: OgCardData;
  stored: OgMap;
}

export interface OgStatus {
  /** What the engine is doing for this tournament. */
  state: 'idle' | 'checking' | 'rendering' | 'error';
  kind?: OgKind;
  error?: string;
  source?: OgSource;
  /** Latest known entries (server copy merged with this tab's uploads). */
  og: OgMap;
}

const known = new Map<string, OgMap>();
const lastTry = new Map<string, Partial<Record<OgKind, number>>>();
const lastCheck = new Map<string, number>();
const statuses = new Map<string, OgStatus>();
const listeners = new Map<string, Set<(s: OgStatus) => void>>();
const pending = new Map<string, { timer: ReturnType<typeof setTimeout>; force: boolean }>();
let chain: Promise<void> = Promise.resolve();

function emit(slug: string, patch: Partial<OgStatus>): void {
  const next: OgStatus = { ...(statuses.get(slug) ?? { state: 'idle', og: {} }), ...patch };
  statuses.set(slug, next);
  listeners.get(slug)?.forEach(fn => fn(next));
}

export function ogStatus(slug: string): OgStatus {
  return statuses.get(slug) ?? { state: 'idle', og: known.get(slug) ?? {} };
}

export function subscribeOgStatus(slug: string, fn: (s: OgStatus) => void): () => void {
  if (!listeners.has(slug)) listeners.set(slug, new Set());
  listeners.get(slug)!.add(fn);
  return () => listeners.get(slug)?.delete(fn);
}

/** Per kind the newer of two entries (by `at`). */
export function mergeOg(a: OgMap, b: OgMap): OgMap {
  const out: OgMap = { ...a };
  for (const kind of OG_KINDS) {
    const x = a[kind];
    const y = b[kind];
    if (y && (!x || (y.at || '') >= (x.at || ''))) out[kind] = y;
  }
  return out;
}

/** Everything the cards of a tournament need, read through the data service. */
export async function loadOgSource(slug: string): Promise<OgSource> {
  const bundle = await dataService.getTournament(slug);
  const t = bundle.tournament;
  const [teams, auction] = await Promise.all([dataService.getTeams(t.id), dataService.getAuctionSession(t.id).catch(() => null)]);
  // Wrapped stats (the wrapped and replay cards, the auction card's results line): one cached GET.
  const wrapped: WrappedStats | null = auction ? await dataService.getWrapped(t.id).catch(() => null) : null;
  const theme = tournamentThemeOf(bundle.settings) ?? defaultExperience?.meta.id ?? 'deadline-day';
  const data = ogCardDataOf({
    tournament: t,
    theme,
    teams: teams ?? [],
    auction: auction ? { status: auction.status, phase: auction.phase ?? null } : null,
    wrapped,
  });
  const stored = mergeOg(ogOfSettings(bundle.settings), known.get(slug) ?? {});
  known.set(slug, stored);
  return { tournamentId: t.id, slug: t.slug, isPublic: t.is_public, theme, data, stored };
}

interface UploadAnswer {
  kind: OgKind;
  entry: OgEntry;
  og: OgMap;
  stored: boolean;
}

export async function uploadOgImage(tournamentId: string, kind: OgKind, blob: Blob, inputs: string, summary: string | null): Promise<UploadAnswer> {
  const qs = new URLSearchParams({ inputs });
  if (kind === 'wrapped' && summary) qs.set('summary', summary);
  return api<UploadAnswer>('PUT', `/api/tournaments/${encodeURIComponent(tournamentId)}/og/${kind}?${qs}`, blob);
}

const idle = () =>
  new Promise<void>(resolve => {
    const ric = (window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
    if (ric) ric(() => resolve(), { timeout: 4000 });
    else setTimeout(resolve, 200);
  });

const visible = () =>
  document.visibilityState === 'visible'
    ? Promise.resolve()
    : new Promise<void>(resolve => {
        const on = () => {
          if (document.visibilityState !== 'visible') return;
          document.removeEventListener('visibilitychange', on);
          resolve();
        };
        document.addEventListener('visibilitychange', on);
      });

async function run(slug: string, force: boolean): Promise<void> {
  await visible();
  await idle();
  emit(slug, { state: 'checking', error: undefined, kind: undefined });
  let source: OgSource;
  try {
    source = await loadOgSource(slug);
  } catch (e) {
    emit(slug, { state: 'error', error: e instanceof Error ? e.message : String(e) });
    return;
  }
  lastCheck.set(slug, Date.now());
  emit(slug, { source, og: source.stored });
  if (!source.isPublic && !force) {
    emit(slug, { state: 'idle' });
    return;
  }
  const tries = lastTry.get(slug) ?? {};
  lastTry.set(slug, tries);
  const kinds = staleOgKinds(source.data, source.stored, tries, Date.now(), { force });
  let failed: string | undefined;
  // Our own renders change the page under the user for a moment: in idle time, one at a time.
  const { renderOgImage } = await import('./render');
  for (const kind of kinds) {
    await visible();
    await idle();
    tries[kind] = Date.now();
    emit(slug, { state: 'rendering', kind });
    try {
      const image = await renderOgImage(kind, source.data, source.theme);
      const answer = await uploadOgImage(source.tournamentId, kind, image.blob, ogInputsHash(kind, source.data), kind === 'wrapped' ? wrappedSummaryOf(source.data.wrapped) : null);
      const og = mergeOg(known.get(slug) ?? {}, answer.og);
      known.set(slug, og);
      source = { ...source, stored: og };
      emit(slug, { og, source });
    } catch (e) {
      failed = e instanceof Error ? e.message : String(e);
      console.warn(`[og] ${slug} ${kind}: ${failed}`);
    }
  }
  emit(slug, { state: failed ? 'error' : 'idle', kind: undefined, error: failed });
  // Kinds that changed again within a minute of their last drawing: check again when allowed.
  const wait = ogRetryDelay(source.data, source.stored, tries, Date.now());
  if (wait !== null) requestOgRefresh(slug, { delayMs: wait + 1000 });
}

export interface RefreshOptions {
  /** Redraw every applicable kind, private tournaments included (the manual action). */
  force?: boolean;
  /** Debounce: further requests within this time merge into one check. */
  delayMs?: number;
  /** Skip when this tournament was checked less than this long ago (navigation, dashboard). */
  minCheckIntervalMs?: number;
}

/** Ask for a check (and redraws) of one tournament's link preview images. */
export function requestOgRefresh(slug: string, opts: RefreshOptions = {}): void {
  if (!ogUploadsAvailable || typeof window === 'undefined' || !slug) return;
  const force = !!opts.force;
  if (!force && opts.minCheckIntervalMs && Date.now() - (lastCheck.get(slug) ?? 0) < opts.minCheckIntervalMs) return;
  const prev = pending.get(slug);
  if (prev) clearTimeout(prev.timer);
  const merged = force || !!prev?.force;
  const timer = setTimeout(() => {
    pending.delete(slug);
    chain = chain.then(() => run(slug, merged)).catch(() => undefined);
  }, opts.delayMs ?? 1500);
  pending.set(slug, { timer, force: merged });
}

/** Test hook: forget everything. */
export function resetOgRefreshState(): void {
  known.clear();
  lastTry.clear();
  lastCheck.clear();
  statuses.clear();
  pending.forEach(p => clearTimeout(p.timer));
  pending.clear();
}
