/**
 * Link preview images from the organiser's side (docs/design/LINK_PREVIEWS.md). The images are drawn
 * on the server (worker/og/renderer.ts) when they are first requested, after the writes that change
 * them, and by a 30-minute cron; the browser never draws or uploads them any more. This module:
 *   - loadOgSource: the card data as the in-app preview needs it (private tournaments, images not
 *     drawn yet), read through the data service;
 *   - fetchOgStatus / refreshOgImages: GET /api/tournaments/:id/og (each kind's input hash, whether
 *     the stored image is up to date, its URL) and POST /api/tournaments/:id/og/refresh (owner /
 *     co-admin, public tournaments, rate-limited on the server: draw now).
 */
import { BACKEND } from '@/lib/backend';
import { api } from '@/lib/cloudflare/api';
import { dataService } from '@/lib/supabase/dataService';
import { defaultExperience } from '@/features/auction/experiences/registry';
import { tournamentThemeOf } from '@/lib/tournament/theme';
import type { OgImageType, OgKind } from '@/lib/og/contract';
import { ogCardDataOf, type OgCardData } from '@/lib/og/inputs';
import type { WrappedStats } from '@/features/auction/wrapped/contract';

/** The images are drawn by the Worker: the demo and Supabase backends only preview the cards. */
export const ogServerAvailable = BACKEND === 'cloudflare';

export interface OgSource {
  tournamentId: string;
  slug: string;
  isPublic: boolean;
  theme: string;
  data: OgCardData;
}

/** Everything the in-app card preview needs, read through the data service. */
export async function loadOgSource(slug: string): Promise<OgSource> {
  const bundle = await dataService.getTournament(slug);
  const t = bundle.tournament;
  const [teams, auction] = await Promise.all([dataService.getTeams(t.id), dataService.getAuctionSession(t.id).catch(() => null)]);
  const wrapped: WrappedStats | null = auction ? await dataService.getWrapped(t.id).catch(() => null) : null;
  const theme = tournamentThemeOf(bundle.settings) ?? defaultExperience?.meta.id ?? 'deadline-day';
  const data = ogCardDataOf({
    tournament: t,
    theme,
    teams: teams ?? [],
    auction: auction ? { status: auction.status, phase: auction.phase ?? null } : null,
    wrapped,
  });
  return { tournamentId: t.id, slug: t.slug, isPublic: t.is_public, theme, data };
}

/** One kind as GET /api/tournaments/:id/og answers it (worker/routes/og.ts OgKindStatus). */
export interface OgKindStatus {
  kind: OgKind;
  effective: OgKind;
  hash: string;
  upToDate: boolean;
  at: string | null;
  type: OgImageType | null;
  path: string;
}

export interface OgServerStatus {
  visible: boolean;
  kinds: OgKindStatus[];
  usage?: { day: string; usedMs: number; budgetMs: number; exhausted: boolean; renders: number } | null;
  /** POST .../refresh only: per drawn kind, and whether it finished in time. */
  results?: { kind: OgKind; ok: boolean; source?: string; reason?: string }[] | null;
  done?: boolean;
}

export function fetchOgStatus(tournamentId: string): Promise<OgServerStatus> {
  return api<OgServerStatus>('GET', `/api/tournaments/${encodeURIComponent(tournamentId)}/og`);
}

/** Draws the out-of-date images now (`force`: all of them) and answers with the new state. */
export function refreshOgImages(tournamentId: string, force = true): Promise<OgServerStatus> {
  return api<OgServerStatus>('POST', `/api/tournaments/${encodeURIComponent(tournamentId)}/og/refresh`, { force });
}
