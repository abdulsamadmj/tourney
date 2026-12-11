/**
 * What each Open Graph card is drawn from, its input hash, and when it must be redrawn
 * (docs/design/LINK_PREVIEWS.md). Pure: shared by the Worker (worker/og/**: the server computes the
 * hash from D1 on every page and image request, and it is the `?v=` of the image URL), the server
 * card template (src/lib/og/cardHtml.ts), the in-app preview (src/features/og/OgCard.tsx) and the
 * unit tests.
 *
 * A stored image is stale when its `inputs` differs from the hash of the current inputs. The hash
 * covers only what the card shows (name, logo, date, venue, theme, plus per kind: the teams count,
 * the team names / badges / colours and the auction state (with the sold count and spend once it is
 * over), the wrapped headline (top signing, biggest spender), the replay totals), the sport (only
 * when it is not football) and OG_TEMPLATE_VERSION, so a template change redraws every card once.
 */
import type { WrappedStats, WrappedTeam } from '../../features/auction/wrapped/contract';
import { SPORT_FEATURES, SPORT_WORDS, sportOf, type Sport } from '../sport/sport';
import { OG_KINDS, OG_SUMMARY_MAX, type OgKind } from './contract';

/**
 * Bump when the card template (src/lib/og/cardHtml.ts, src/features/og/og.css) changes visibly:
 * every hash changes, so every card is redrawn on its next request (and by the cron).
 * 2: drawn on the server (Browser Run); the auction card's results line is hashed.
 * (The fund card, added later, has its own inputs; the existing cards keep their hashes.)
 * (Sports other than football (tournaments.sport, 0022) are hashed with the sport, so their cards,
 * once drawn as football, are redrawn; football cards keep their hashes.)
 */
export const OG_TEMPLATE_VERSION = 2;

export type OgAuctionState = 'before' | 'live' | 'after';

/** The public fund (migrations/0012_funding.sql): confirmed contributions only. */
export interface OgFund {
  /** Confirmed contributions plus breakdown items a sponsor covers. */
  raisedPaise: number;
  goalRupees: number;
  donors: number;
}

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
  /** tournaments.sport (src/lib/sport/sport.ts): the kicker, the chips and which kinds apply. */
  sport: Sport;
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
  /** Null unless the tournament collects contributions (/t/<slug>/fund). */
  fund: OgFund | null;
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
    /** tournaments.sport; absent or unknown: football. */
    sport?: string | null;
  };
  theme: string | null;
  teams: { id: string; name: string; logo_url: string | null; primary_color?: string | null; secondary_color?: string | null; status?: string }[];
  auction: { status: string; phase?: string | null } | null;
  wrapped: WrappedStats | null;
  fund?: OgFund | null;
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
    sport: sportOf(src.tournament),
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
    fund: src.fund ?? null,
  };
}

/**
 * Whether a kind has anything to show: wrapped needs a sale, replay needs a bid or a sale, fund an
 * open fund; auction, wrapped and replay need a sport with the player auction.
 */
export function ogKindApplies(kind: OgKind, d: OgCardData): boolean {
  if (kind === 'fund') return !!d.fund;
  // A sport without the player auction (badminton) shares the tournament card for every auction kind.
  if (!SPORT_FEATURES[d.sport].auction && (kind === 'auction' || kind === 'wrapped' || kind === 'replay')) return false;
  if (kind === 'wrapped') return !!d.wrapped?.topSigning;
  if (kind === 'replay') return !!d.wrapped && (d.wrapped.totals.playersSold > 0 || d.wrapped.totals.bids > 0);
  return true;
}

/**
 * The kind whose image a URL of `kind` serves: wrapped and replay show the tournament card until
 * they have something to show (ogKindApplies), so no separate image is drawn for them.
 */
export function ogEffectiveKind(kind: OgKind, d: OgCardData): OgKind {
  return ogKindApplies(kind, d) ? kind : 'tournament';
}

const teamKey = (t: Pick<WrappedTeam, 'name' | 'logoUrl'> | null | undefined) => (t ? [t.name, t.logoUrl ?? ''] : null);

/** The values a kind's card shows (what its hash covers). */
export function ogInputsOf(kind: OgKind, d: OgCardData): unknown {
  const t = d.tournament;
  const common: unknown[] = [OG_TEMPLATE_VERSION, kind, d.theme ?? '', t.name, t.logoUrl ?? '', t.date ?? '', t.venue ?? ''];
  // Football (the first sport) adds nothing, so its hashes did not change when sports came.
  if (d.sport !== 'football') common.push(d.sport);
  const w = d.wrapped;
  switch (kind) {
    case 'tournament':
      return [...common, d.teams.length];
    case 'auction':
      return [
        ...common,
        d.auction,
        d.teams.map(x => [x.name, x.logoUrl ?? '', x.primary ?? '', x.secondary ?? '']),
        // the results line (players sold, tokens spent) is shown once the auction is over
        d.auction === 'after' && w ? [w.totals.playersSold, w.totals.spent] : null,
      ];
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
    case 'fund':
      return [...common, d.fund ? [d.fund.raisedPaise, d.fund.goalRupees, d.fund.donors] : null];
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

const fmtNum = (n: number) => Math.round(n).toLocaleString('en-IN');

/** The tournament card's kicker: "Football tournament", "Badminton tournament". */
export const ogSportKicker = (d: Pick<OgCardData, 'sport'>) => `${SPORT_WORDS[d.sport].name} tournament`;

/** The tournament card's count chip: "8 teams", "24 entries" (null without any). */
export function ogTeamsChip(d: Pick<OgCardData, 'sport' | 'teams'>): string | null {
  const n = d.teams.length;
  if (n <= 0) return null;
  const w = SPORT_WORDS[d.sport];
  return `${fmtNum(n)} ${(n === 1 ? w.team : w.teams).toLowerCase()}`;
}

/**
 * The tournament card's "what is here" chip: "Fixtures · Standings · Live auction" (football),
 * "Fixtures · Draws · Live courts" (badminton: the draw of each category, a scoreboard per court).
 */
export function ogFeaturesChip(d: Pick<OgCardData, 'sport'>): string {
  const f = SPORT_FEATURES[d.sport];
  const w = SPORT_WORDS[d.sport];
  return ['Fixtures', f.categories ? 'Draws' : 'Standings', f.auction ? 'Live auction' : `Live ${w.venues.toLowerCase()}`].join(' · ');
}

/** Share of the goal raised, 0-100 (0 without a goal). */
export function fundPercent(f: Pick<OgFund, 'raisedPaise' | 'goalRupees'>): number {
  return f.goalRupees > 0 ? Math.min(100, (f.raisedPaise / (f.goalRupees * 100)) * 100) : 0;
}

/** "₹12,500" (whole rupees, Indian grouping). */
export const fmtRupees = (paise: number) => `₹${Math.floor(paise / 100).toLocaleString('en-IN')}`;

/** The fund page description: "₹12,500 raised of ₹50,000 (25%) from 18 verified contributions." */
export function fundSummaryOf(f: OgFund | null): string | null {
  if (!f) return null;
  const raised = fmtRupees(f.raisedPaise);
  const goal = f.goalRupees > 0 ? ` of ${fmtRupees(f.goalRupees * 100)} (${Math.floor(fundPercent(f))}%)` : '';
  const who = f.donors > 0 ? ` from ${f.donors.toLocaleString('en-IN')} verified ${f.donors === 1 ? 'contribution' : 'contributions'}` : '';
  return `${raised} raised${goal}${who}.`;
}

/** The wrapped page description line: "Rahul Raj K to Switch FC for 540 · Switch FC spent 940". */
export function wrappedSummaryOf(w: WrappedStats | null): string | null {
  if (!w?.topSigning) return null;
  const top = `${w.topSigning.player.name} to ${w.topSigning.team.name} for ${fmtNum(w.topSigning.price)}`;
  const spender = w.biggestSpender ? `${w.biggestSpender.team.name} spent ${fmtNum(w.biggestSpender.spent)}` : null;
  const full = spender ? `${top} · ${spender}` : top;
  if ([...full].length <= OG_SUMMARY_MAX) return full;
  return [...top].length <= OG_SUMMARY_MAX ? top : `${[...top].slice(0, OG_SUMMARY_MAX - 1).join('')}…`;
}
