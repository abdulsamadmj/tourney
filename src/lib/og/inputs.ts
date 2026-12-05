/**
 * What each Open Graph card is drawn from, its input hash, and when an admin's browser should
 * redraw it (docs/design/LINK_PREVIEWS.md, WP2). Pure: shared by the card templates
 * (src/features/og/OgCard.tsx), the auto-refresh (src/features/og/refresh.ts) and the unit tests.
 *
 * A stored image is stale when its `inputs` differs from the hash of the current inputs. The hash
 * covers only what the card shows (name, logo, date, venue, theme, plus per kind: the teams count,
 * the team names / badges / colours and the auction state, the wrapped headline stats, the replay
 * totals) and OG_TEMPLATE_VERSION, so a template change redraws every card once.
 */
import type { WrappedStats, WrappedTeam } from '@/features/auction/wrapped/contract';
import { OG_KINDS, OG_SUMMARY_MAX, type OgKind, type OgMap } from './contract';

/** Bump when the card templates change visibly: every stored card is redrawn on the next admin visit. */
export const OG_TEMPLATE_VERSION = 1;

/** Never redraw the same kind of the same tournament more often than this (auto-refresh). */
export const OG_MIN_INTERVAL_MS = 60_000;

export type OgAuctionState = 'before' | 'live' | 'after';

export interface OgTeam {
  id: string;
  name: string;
  logoUrl: string | null;
  primary: string | null;
  secondary: string | null;
}

/** Everything the four cards need, in display form. */
export interface OgCardData {
  theme: string | null;
  tournament: {
    name: string;
    slug: string;
    logoUrl: string | null;
    /** YYYY-MM-DD or null. */
    date: string | null;
    venue: string | null;
  };
  teams: OgTeam[];
  auction: OgAuctionState;
  /** Null until the auction has data (GET /api/tournaments/:id/wrapped). */
  wrapped: WrappedStats | null;
}

/** Raw rows as the data service answers them. */
export interface OgSourceInput {
  tournament: {
    name: string;
    slug: string;
    logo_url: string | null;
    tournament_date?: string | null;
    venue_name?: string | null;
    venue_address?: string | null;
  };
  theme: string | null;
  teams: { id: string; name: string; logo_url: string | null; primary_color?: string | null; secondary_color?: string | null; status?: string }[];
  auction: { status: string; phase?: string | null } | null;
  wrapped: WrappedStats | null;
}

const clean = (s: string | null | undefined) => (typeof s === 'string' && s.trim() ? s.trim() : null);

export function auctionStateOf(a: OgSourceInput['auction'], wrapped?: WrappedStats | null): OgAuctionState {
  if (wrapped?.finished) return 'after';
  if (!a) return 'before';
  if (a.status === 'completed' || a.phase === 'done') return 'after';
  if (a.status === 'active' || a.status === 'paused') return 'live';
  return 'before';
}

export function ogCardDataOf(src: OgSourceInput): OgCardData {
  const date = clean(src.tournament.tournament_date ?? null);
  return {
    theme: src.theme,
    tournament: {
      name: src.tournament.name,
      slug: src.tournament.slug,
      logoUrl: clean(src.tournament.logo_url),
      date: date && /^\d{4}-\d{2}-\d{2}/.test(date) ? date.slice(0, 10) : null,
      venue: clean(src.tournament.venue_name) ?? clean(src.tournament.venue_address),
    },
    teams: src.teams
      .filter(t => !t.status || t.status === 'active')
      .map(t => ({ id: t.id, name: t.name, logoUrl: clean(t.logo_url), primary: clean(t.primary_color), secondary: clean(t.secondary_color) })),
    auction: auctionStateOf(src.auction, src.wrapped),
    wrapped: src.wrapped,
  };
}

/** Whether a kind has anything to show: wrapped needs a sale, replay needs a bid or a sale. */
export function ogKindApplies(kind: OgKind, d: OgCardData): boolean {
  if (kind === 'wrapped') return !!d.wrapped?.topSigning;
  if (kind === 'replay') return !!d.wrapped && (d.wrapped.totals.playersSold > 0 || d.wrapped.totals.bids > 0);
  return true;
}

const teamKey = (t: Pick<WrappedTeam, 'name' | 'logoUrl'> | null | undefined) => (t ? [t.name, t.logoUrl ?? ''] : null);

/** The values a kind's card shows (what its hash covers). */
export function ogInputsOf(kind: OgKind, d: OgCardData): unknown {
  const t = d.tournament;
  const common = [OG_TEMPLATE_VERSION, kind, d.theme ?? '', t.name, t.logoUrl ?? '', t.date ?? '', t.venue ?? ''];
  const w = d.wrapped;
  switch (kind) {
    case 'tournament':
      return [...common, d.teams.length];
    case 'auction':
      return [...common, d.auction, d.teams.map(x => [x.name, x.logoUrl ?? '', x.primary ?? '', x.secondary ?? ''])];
    case 'wrapped':
      return [
        ...common,
        d.auction,
        w?.topSigning ? [w.topSigning.player.name, w.topSigning.player.photoUrl ?? '', w.topSigning.price, teamKey(w.topSigning.team)] : null,
        w?.biggestSpender ? [teamKey(w.biggestSpender.team), w.biggestSpender.spent, w.biggestSpender.signings] : null,
        w ? [w.totals.playersSold, w.totals.spent] : null,
      ];
    case 'replay':
      return [...common, d.auction, w ? [w.totals.playersSold, w.totals.spent, w.totals.bids, w.totals.durationMin] : null];
  }
}

/** Two independent 32-bit FNV-1a style hashes of a string: 16 hex chars. Stable across runtimes. */
export function hash16(s: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193 ^ s.length;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ c, 0x5bd1e995);
    h2 ^= h2 >>> 15;
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 0x85ebca6b) >>> 0;
  h2 = Math.imul(h2 ^ (h2 >>> 13), 0xc2b2ae35) >>> 0;
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

export function ogInputsHash(kind: OgKind, d: OgCardData): string {
  return hash16(JSON.stringify(ogInputsOf(kind, d)));
}

export function ogInputsHashes(d: OgCardData): Record<OgKind, string> {
  return Object.fromEntries(OG_KINDS.map(k => [k, ogInputsHash(k, d)])) as Record<OgKind, string>;
}

/**
 * The kinds to redraw now, in OG_KINDS order: applicable, and stored `inputs` missing or different,
 * and (unless `force`) not tried within OG_MIN_INTERVAL_MS (`lastTry`: kind -> ms of the last
 * attempt). `force` (the manual refresh) redraws every applicable kind.
 */
export function staleOgKinds(
  d: OgCardData,
  stored: OgMap,
  lastTry: Partial<Record<OgKind, number>>,
  now: number,
  opts: { force?: boolean } = {},
): OgKind[] {
  return OG_KINDS.filter(kind => {
    if (!ogKindApplies(kind, d)) return false;
    if (opts.force) return true;
    if (stored[kind]?.inputs === ogInputsHash(kind, d)) return false;
    const last = lastTry[kind];
    return last === undefined || now - last >= OG_MIN_INTERVAL_MS;
  });
}

/**
 * Stale kinds held back by OG_MIN_INTERVAL_MS: how long until the first of them may be redrawn
 * (ms), or null when none is waiting. The auto-refresh checks again then, so a change made within a
 * minute of the last drawing is not lost.
 */
export function ogRetryDelay(d: OgCardData, stored: OgMap, lastTry: Partial<Record<OgKind, number>>, now: number): number | null {
  const due = new Set(staleOgKinds(d, stored, lastTry, now));
  const waits = staleOgKinds(d, stored, {}, now)
    .filter(k => !due.has(k))
    .map(k => Math.max(0, OG_MIN_INTERVAL_MS - (now - (lastTry[k] ?? now))));
  return waits.length ? Math.min(...waits) : null;
}

const fmtNum = (n: number) => Math.round(n).toLocaleString('en-IN');

/** The wrapped page description line: "Rahul Raj K to Switch FC for 540 · Switch FC spent 940". */
export function wrappedSummaryOf(w: WrappedStats | null): string | null {
  if (!w?.topSigning) return null;
  const top = `${w.topSigning.player.name} to ${w.topSigning.team.name} for ${fmtNum(w.topSigning.price)}`;
  const spender = w.biggestSpender ? `${w.biggestSpender.team.name} spent ${fmtNum(w.biggestSpender.spent)}` : null;
  const full = spender ? `${top} · ${spender}` : top;
  if ([...full].length <= OG_SUMMARY_MAX) return full;
  return [...top].length <= OG_SUMMARY_MAX ? top : `${[...top].slice(0, OG_SUMMARY_MAX - 1).join('')}…`;
}
