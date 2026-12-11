/**
 * What a tournament's link preview cards show, read from D1 on the server (docs/design/LINK_PREVIEWS.md,
 * "Server rendering"). Shared by the page metadata (worker/pages.ts: the `?v=` of each image is the
 * input hash computed here), the image route and card page (worker/routes/og.ts), and the renderer
 * Durable Object (worker/og/renderer.ts: pre-warm and cron).
 *
 * Cost: one D1 batch (the tournament row with its settings, auction and counts, plus the teams). The
 * Wrapped stats (top signing, biggest spender, totals) need the auction's sales and bids: a second
 * batch, only when asked for (`wrapped: true`) and only once the auction has a bid or a sale. CPU is
 * a few hundred microseconds even for a few hundred bids (src/lib/auction/wrapped.ts is linear).
 */
import { OG_KINDS, ogMapOf, type OgKind, type OgMap } from '../../src/lib/og/contract';
import { fundSummaryOf, ogCardDataOf, ogEffectiveKind, ogInputsHash, wrappedSummaryOf, type OgCardData } from '../../src/lib/og/inputs';
import { tournamentThemeOf } from '../../src/lib/tournament/theme';
import type { WrappedStats } from '../../src/features/auction/wrapped/contract';
import { loadWrappedStats } from '../routes/wrapped';

export interface OgTournamentRow {
  id: string;
  name: string;
  slug: string;
  is_public: number;
  disabled_at: string | null;
  description: string | null;
  logo_url: string | null;
  venue_name: string | null;
  venue_address: string | null;
  tournament_date: string | null;
  /** tournaments.sport (0022): 'football' | 'badminton'. */
  sport: string | null;
  start_time: string | null;
  end_time: string | null;
  status: string | null;
  extra_settings: string | null;
  auction_status: string | null;
  auction_phase: string | null;
  team_count: number | null;
  sold_count: number | null;
  bid_count: number | null;
  /** funding_settings.enabled (null: never set up). */
  fund_enabled: number | null;
  fund_goal_rupees: number | null;
  /** Breakdown items a sponsor covers (counted as raised), in paise. */
  fund_sponsored_paise: number | null;
  fund_raised_paise: number | null;
  fund_donors: number | null;
}

export interface OgFacts {
  row: OgTournamentRow;
  /** Public and not disabled by the platform: the only tournaments whose cards are drawn or served. */
  visible: boolean;
  data: OgCardData;
  /** Whether `data.wrapped` was loaded (it stays null when the auction has no bid or sale yet). */
  wrappedLoaded: boolean;
  /** extra_settings.og: what the renderer stored last (hash of the bytes, inputs, type, at). */
  stored: OgMap;
}

const TOURNAMENT_SQL = `SELECT t.id, t.name, t.slug, t.is_public, t.disabled_at, t.description, t.logo_url, t.venue_name, t.venue_address,
        t.tournament_date, t.sport, t.start_time, t.end_time, t.status, s.extra_settings,
        a.status AS auction_status, a.phase AS auction_phase,
        (SELECT COUNT(*) FROM teams WHERE tournament_id = t.id) AS team_count,
        (SELECT COUNT(*) FROM auction_players WHERE tournament_id = t.id AND status = 'sold') AS sold_count,
        (SELECT COUNT(*) FROM bids WHERE auction_id = a.id) AS bid_count,
        f.enabled AS fund_enabled, f.goal_rupees AS fund_goal_rupees,
        (SELECT COALESCE(SUM(json_extract(value, '$.amount_rupees')), 0) FROM json_each(COALESCE(f.breakdown, '[]'))
          WHERE json_extract(value, '$.covered_by') IS NOT NULL) * 100 AS fund_sponsored_paise,
        (SELECT COALESCE(SUM(amount_paise), 0) FROM donations WHERE tournament_id = t.id AND status = 'confirmed') AS fund_raised_paise,
        (SELECT COUNT(*) FROM donations WHERE tournament_id = t.id AND status = 'confirmed') AS fund_donors
   FROM tournaments t
   LEFT JOIN tournament_settings s ON s.tournament_id = t.id
   LEFT JOIN auctions a ON a.tournament_id = t.id
   LEFT JOIN funding_settings f ON f.tournament_id = t.id`;

// Same order as the teams list the app shows (worker/db/queries.ts listTeams).
const TEAMS_SQL = `SELECT id, name, logo_url, primary_color, secondary_color, status FROM teams`;

interface TeamRow {
  id: string;
  name: string;
  logo_url: string | null;
  primary_color: string | null;
  secondary_color: string | null;
  status: string | null;
}

function parseExtra(raw: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    const v: unknown = JSON.parse(raw);
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Whether the auction has anything for the Wrapped and replay cards. */
const hasAuctionData = (row: OgTournamentRow) => (row.sold_count ?? 0) > 0 || (row.bid_count ?? 0) > 0;

/**
 * The facts of a tournament by slug or id; null when it does not exist. `wrapped`: also load the
 * Wrapped stats (needed by the auction card's results line, the wrapped and replay cards).
 */
export async function loadOgFacts(db: D1Database, by: { slug: string } | { id: string }, opts: { wrapped?: boolean } = {}): Promise<OgFacts | null> {
  const [where, value] = 'slug' in by ? ['slug = ?1', by.slug] : ['id = ?1', by.id];
  const [tRes, teamsRes] = await db.batch([
    db.prepare(`${TOURNAMENT_SQL} WHERE t.${where}`).bind(value),
    db.prepare(`${TEAMS_SQL} WHERE tournament_id = (SELECT id FROM tournaments WHERE ${where}) ORDER BY name`).bind(value),
  ]);
  const row = (tRes.results as unknown as OgTournamentRow[])[0];
  if (!row) return null;
  const extra = parseExtra(row.extra_settings);
  const visible = !!row.is_public && !row.disabled_at;
  let wrapped: WrappedStats | null = null;
  let wrappedLoaded = false;
  if (opts.wrapped && visible && row.auction_status !== null && hasAuctionData(row)) {
    wrapped = await loadWrappedStats(db, row);
    wrappedLoaded = true;
  }
  const data = ogCardDataOf({
    tournament: row,
    theme: tournamentThemeOf({ extra_settings: extra }),
    teams: (teamsRes.results as unknown as TeamRow[]).map(t => ({ ...t, status: t.status ?? undefined })),
    auction: row.auction_status ? { status: row.auction_status, phase: row.auction_phase } : null,
    wrapped,
    fund: row.fund_enabled
      ? { raisedPaise: (row.fund_raised_paise ?? 0) + (row.fund_sponsored_paise ?? 0), goalRupees: row.fund_goal_rupees ?? 0, donors: row.fund_donors ?? 0 }
      : null,
  });
  return { row, visible, data, wrappedLoaded: wrappedLoaded || !hasAuctionData(row), stored: ogMapOf(extra.og) };
}

/** Kinds whose card depends on the Wrapped stats. */
export const needsWrapped = (kind: OgKind) => kind !== 'tournament' && kind !== 'fund';

export interface OgKindState {
  /** The kind whose image is served for this URL kind (wrapped / replay without data: tournament). */
  effective: OgKind;
  /** Input hash of the effective kind: the `?v=` and the stored object's `inputs`. */
  hash: string;
}

/** Effective kind and hash of each kind (needs facts loaded with `wrapped` for kinds other than tournament). */
export function ogKindStates(facts: OgFacts): Record<OgKind, OgKindState> {
  const out = {} as Record<OgKind, OgKindState>;
  for (const kind of OG_KINDS) {
    const effective = ogEffectiveKind(kind, facts.data);
    out[kind] = { effective, hash: ogInputsHash(effective, facts.data) };
  }
  return out;
}

export function ogKindState(facts: OgFacts, kind: OgKind): OgKindState {
  const effective = ogEffectiveKind(kind, facts.data);
  return { effective, hash: ogInputsHash(effective, facts.data) };
}

/** The Wrapped page description from the facts (top signing + biggest spender), or null. */
export const ogWrappedSummary = (facts: OgFacts) => wrappedSummaryOf(facts.data.wrapped);

/** The fund page description (raised, goal, verified contributions), or null without an open fund. */
export const ogFundSummary = (facts: OgFacts) => fundSummaryOf(facts.data.fund);
