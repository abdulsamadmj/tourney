/**
 * Auction Wrapped stats engine (contract: src/features/auction/wrapped/contract.ts). Pure and
 * dependency-free: the Worker (`GET /api/tournaments/:id/wrapped`), the demo store and the tests
 * all call `buildWrapped`. Linear in bids + auction rows apart from one sort of the bids
 * (~400 bids is well under 1 ms).
 *
 * Definitions (every stat is null when it cannot be computed):
 * - A **sale** is an auction row with status `sold`, a winning team and a final price, that was
 *   not placed by the randomiser (`allocation = 'random'`, free, counted in `totals.randomised`).
 * - A **lot** is one player's bids (a player re-auctioned after going unsold is still one lot).
 * - `totals.bids` counts every bid; `durationMin` is the first bid to the last sale (or the last
 *   bid when nothing sold), in whole minutes.
 * - `topSigning`: the dearest sale (ties: the earliest sold). `bargain`: the cheapest sale (ties:
 *   the earliest); null with fewer than two sales, where it would just repeat the top signing.
 * - `mostCompetitive`: the lot with the most bids (ties: higher price, then earliest first bid).
 * - `biggestSpender`: most tokens spent on sales (ties: more signings, then name); `purse` is the
 *   team wallet's allocation, else the tournament's token budget; `share` = spent / total spent.
 * - `mostActive`: the club that placed the most bids (ties: more lots, then name).
 * - `rivalry`: the two clubs that both bid on the most lots (ties: more bids by the two on those
 *   lots, then names); `bidsBetween` counts the pair's bids on their shared lots.
 * - `biggestJump`: the largest raise of one bid over the previous bid on the same lot, credited to
 *   the club that made it (ties: the earliest).
 * - `longestLot`: the longest first-bid-to-last-bid span on a lot with two or more bids.
 * - `quickestSale`: the shortest span from a sale's first bid to its hammer (`auctioned_at`). The
 *   nomination time is not stored, so a sale's clock starts at its first bid; sales without bids
 *   or without `auctioned_at` are not considered.
 * - `squads`: every club with its sales (randomiser placements excluded), most spent first.
 * No player ratings are read or returned.
 */
import type {
  WrappedPlayer,
  WrappedStats,
  WrappedTeam,
} from '../../features/auction/wrapped/contract';

export interface WrappedInput {
  tournament: { id: string; name: string; slug: string; logo_url?: string | null; tournament_date?: string | null };
  settings?: { token_budget_per_team?: number | null } | null;
  teams: {
    id: string;
    name: string;
    logo_url?: string | null;
    primary_color?: string | null;
    secondary_color?: string | null;
    wallet?: { allocated_tokens?: number | null } | null;
  }[];
  players: { id: string; full_name: string; photo_url?: string | null; position?: string | null }[];
  auctionPlayers: {
    player_id: string;
    status: string;
    final_price?: number | null;
    winning_team_id?: string | null;
    starting_bid?: number | null;
    allocation?: string | null;
    auctioned_at?: string | null;
    order_index?: number | null;
  }[];
  bids: { player_id: string; team_id: string; amount: number; created_at: string }[];
}

const HEX = /^#[0-9a-f]{6}$/i;

/** ISO or SQLite 'YYYY-MM-DD HH:MM:SS' (UTC) to epoch ms; NaN when unreadable. */
export function toMs(ts: string | null | undefined): number {
  if (!ts) return NaN;
  let s = ts.trim();
  if (/^\d{4}-\d{2}-\d{2} \d/.test(s)) s = s.replace(' ', 'T');
  if (/T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(s)) s += 'Z';
  return Date.parse(s);
}

const round2 = (n: number) => Math.round(n * 100) / 100;

interface Sale {
  playerId: string;
  teamId: string;
  price: number;
  at: number;
  order: number;
}

interface Lot {
  playerId: string;
  bids: { teamId: string; amount: number; at: number }[];
}

/** Earlier wins; NaN (unknown time) sorts last, then catalogue order. */
const earlier = (a: { at: number; order: number }, b: { at: number; order: number }) => {
  const an = Number.isNaN(a.at), bn = Number.isNaN(b.at);
  if (an !== bn) return an ? 1 : -1;
  if (!an && a.at !== b.at) return a.at - b.at;
  return a.order - b.order;
};

export function buildWrapped(input: WrappedInput): WrappedStats {
  const { tournament } = input;

  // --- lookups ---------------------------------------------------------------------------------
  const teamRows = new Map(input.teams.map(t => [t.id, t]));
  const teamCache = new Map<string, WrappedTeam>();
  const team = (id: string): WrappedTeam => {
    let t = teamCache.get(id);
    if (!t) {
      const row = teamRows.get(id);
      t = {
        id,
        name: row?.name ?? 'Unknown club',
        logoUrl: row?.logo_url || null,
        primary: row?.primary_color && HEX.test(row.primary_color) ? row.primary_color : null,
        secondary: row?.secondary_color && HEX.test(row.secondary_color) ? row.secondary_color : null,
      };
      teamCache.set(id, t);
    }
    return t;
  };
  const playerRows = new Map(input.players.map(p => [p.id, p]));
  const player = (id: string): WrappedPlayer => {
    const row = playerRows.get(id);
    return { id, name: row?.full_name ?? 'Unknown player', photoUrl: row?.photo_url || null, position: row?.position ?? null };
  };
  const apByPlayer = new Map(input.auctionPlayers.map(ap => [ap.player_id, ap]));

  // --- sales -----------------------------------------------------------------------------------
  const sales: Sale[] = [];
  let randomised = 0;
  let unsold = 0;
  input.auctionPlayers.forEach((ap, i) => {
    if (ap.allocation === 'random') {
      randomised++;
      return;
    }
    if (ap.status === 'sold' && ap.winning_team_id && typeof ap.final_price === 'number') {
      sales.push({ playerId: ap.player_id, teamId: ap.winning_team_id, price: ap.final_price, at: toMs(ap.auctioned_at), order: ap.order_index ?? i });
    } else if (ap.status === 'unsold' || ap.status === 'passed') {
      unsold++;
    }
  });
  const saleByPlayer = new Map(sales.map(s => [s.playerId, s]));
  const spent = sales.reduce((n, s) => n + s.price, 0);

  // --- lots (bids by player, in time order) ---------------------------------------------------
  const sorted = input.bids
    .map((b, i) => ({ b, i, at: toMs(b.created_at) }))
    .sort((x, y) => (x.at === y.at || (Number.isNaN(x.at) && Number.isNaN(y.at)) ? x.i - y.i : Number.isNaN(x.at) ? 1 : Number.isNaN(y.at) ? -1 : x.at - y.at));
  const lots = new Map<string, Lot>();
  const bidsByTeam = new Map<string, { bids: number; lots: Set<string> }>();
  let firstBid = NaN;
  let lastBid = NaN;
  for (const { b, at } of sorted) {
    let lot = lots.get(b.player_id);
    if (!lot) lots.set(b.player_id, (lot = { playerId: b.player_id, bids: [] }));
    lot.bids.push({ teamId: b.team_id, amount: b.amount, at });
    let tb = bidsByTeam.get(b.team_id);
    if (!tb) bidsByTeam.set(b.team_id, (tb = { bids: 0, lots: new Set() }));
    tb.bids++;
    tb.lots.add(b.player_id);
    if (!Number.isNaN(at)) {
      if (Number.isNaN(firstBid) || at < firstBid) firstBid = at;
      if (Number.isNaN(lastBid) || at > lastBid) lastBid = at;
    }
  }
  const lotOrder = (playerId: string) => apByPlayer.get(playerId)?.order_index ?? Number.MAX_SAFE_INTEGER;

  // --- totals ----------------------------------------------------------------------------------
  let lastSale = NaN;
  for (const s of sales) if (!Number.isNaN(s.at) && (Number.isNaN(lastSale) || s.at > lastSale)) lastSale = s.at;
  const end = !Number.isNaN(lastSale) ? lastSale : lastBid;
  const durationMin = input.bids.length && !Number.isNaN(firstBid) && !Number.isNaN(end) && end >= firstBid ? Math.round((end - firstBid) / 60000) : null;

  // --- sale stats ------------------------------------------------------------------------------
  let top: Sale | null = null;
  let cheap: Sale | null = null;
  for (const s of sales) {
    if (!top || s.price > top.price || (s.price === top.price && earlier(s, top) < 0)) top = s;
    if (!cheap || s.price < cheap.price || (s.price === cheap.price && earlier(s, cheap) < 0)) cheap = s;
  }

  // --- per-team sales --------------------------------------------------------------------------
  const haul = new Map<string, { spent: number; signings: number; top: Sale | null }>();
  for (const t of input.teams) haul.set(t.id, { spent: 0, signings: 0, top: null });
  for (const s of sales) {
    let h = haul.get(s.teamId);
    if (!h) haul.set(s.teamId, (h = { spent: 0, signings: 0, top: null }));
    h.spent += s.price;
    h.signings++;
    if (!h.top || s.price > h.top.price || (s.price === h.top.price && earlier(s, h.top) < 0)) h.top = s;
  }
  const squads = [...haul.entries()]
    .map(([id, h]) => ({ id, ...h, name: team(id).name }))
    .sort((a, b) => b.spent - a.spent || b.signings - a.signings || a.name.localeCompare(b.name));

  const spender = squads.find(s => s.signings > 0) ?? null;
  const purseOf = (teamId: string): number | null => {
    const w = teamRows.get(teamId)?.wallet?.allocated_tokens;
    if (typeof w === 'number' && w > 0) return w;
    const b = input.settings?.token_budget_per_team;
    return typeof b === 'number' && b > 0 ? b : null;
  };

  // --- lot stats -------------------------------------------------------------------------------
  let busiest: { lot: Lot; clubs: number } | null = null;
  let jump: { playerId: string; teamId: string; from: number; to: number; at: number } | null = null;
  let longest: { playerId: string; seconds: number; at: number } | null = null;
  let quickest: { sale: Sale; seconds: number } | null = null;
  const pairLots = new Map<string, { a: string; b: string; lots: number; bids: number }>();

  for (const lot of lots.values()) {
    const n = lot.bids.length;
    const clubs = new Map<string, number>();
    for (const b of lot.bids) clubs.set(b.teamId, (clubs.get(b.teamId) ?? 0) + 1);

    if (n > 0) {
      if (!busiest) busiest = { lot, clubs: clubs.size };
      else {
        const bn = busiest.lot.bids.length;
        const price = saleByPlayer.get(lot.playerId)?.price ?? -1;
        const bprice = saleByPlayer.get(busiest.lot.playerId)?.price ?? -1;
        if (n > bn || (n === bn && (price > bprice || (price === bprice && earlierLot(lot, busiest.lot) < 0)))) busiest = { lot, clubs: clubs.size };
      }
    }

    for (let i = 1; i < n; i++) {
      const prev = lot.bids[i - 1], cur = lot.bids[i];
      const d = cur.amount - prev.amount;
      if (d <= 0) continue;
      if (!jump || d > jump.to - jump.from || (d === jump.to - jump.from && earlierAt(cur.at, jump.at) < 0)) {
        jump = { playerId: lot.playerId, teamId: cur.teamId, from: prev.amount, to: cur.amount, at: cur.at };
      }
    }

    if (n >= 2) {
      const first = lot.bids[0].at, last = lot.bids[n - 1].at;
      if (!Number.isNaN(first) && !Number.isNaN(last)) {
        const seconds = Math.round((last - first) / 1000);
        if (!longest || seconds > longest.seconds || (seconds === longest.seconds && first < longest.at)) longest = { playerId: lot.playerId, seconds, at: first };
      }
    }

    const sale = saleByPlayer.get(lot.playerId);
    if (sale && n > 0 && !Number.isNaN(sale.at) && !Number.isNaN(lot.bids[0].at)) {
      const seconds = Math.round((sale.at - lot.bids[0].at) / 1000);
      if (seconds >= 0 && (!quickest || seconds < quickest.seconds || (seconds === quickest.seconds && earlier(sale, quickest.sale) < 0))) {
        quickest = { sale, seconds };
      }
    }

    if (clubs.size >= 2) {
      const ids = [...clubs.keys()].sort();
      for (let i = 0; i < ids.length; i++) {
        for (let j = i + 1; j < ids.length; j++) {
          const key = `${ids[i]}|${ids[j]}`;
          let p = pairLots.get(key);
          if (!p) pairLots.set(key, (p = { a: ids[i], b: ids[j], lots: 0, bids: 0 }));
          p.lots++;
          p.bids += clubs.get(ids[i])! + clubs.get(ids[j])!;
        }
      }
    }
  }

  function earlierAt(a: number, b: number): number {
    const an = Number.isNaN(a), bn = Number.isNaN(b);
    if (an !== bn) return an ? 1 : -1;
    return an ? 0 : a - b;
  }
  function earlierLot(a: Lot, b: Lot): number {
    return earlierAt(a.bids[0]?.at ?? NaN, b.bids[0]?.at ?? NaN) || lotOrder(a.playerId) - lotOrder(b.playerId);
  }

  let rival: { a: string; b: string; lots: number; bids: number } | null = null;
  for (const p of pairLots.values()) {
    if (
      !rival ||
      p.lots > rival.lots ||
      (p.lots === rival.lots && (p.bids > rival.bids || (p.bids === rival.bids && pairName(p) < pairName(rival))))
    ) {
      rival = p;
    }
  }
  function pairName(p: { a: string; b: string }) {
    return [team(p.a).name, team(p.b).name].sort().join('|');
  }

  let active: { teamId: string; bids: number; lots: number } | null = null;
  for (const [teamId, tb] of bidsByTeam) {
    const lotsBidOn = tb.lots.size;
    if (
      !active ||
      tb.bids > active.bids ||
      (tb.bids === active.bids && (lotsBidOn > active.lots || (lotsBidOn === active.lots && team(teamId).name.localeCompare(team(active.teamId).name) < 0)))
    ) {
      active = { teamId, bids: tb.bids, lots: lotsBidOn };
    }
  }

  const lotCount = (playerId: string) => lots.get(playerId)?.bids.length ?? 0;
  const busiestSale = busiest ? saleByPlayer.get(busiest.lot.playerId) : undefined;
  const busiestAp = busiest ? apByPlayer.get(busiest.lot.playerId) : undefined;

  return {
    tournament: {
      id: tournament.id,
      name: tournament.name,
      slug: tournament.slug,
      logoUrl: tournament.logo_url || null,
      date: tournament.tournament_date || null,
    },
    totals: {
      playersSold: sales.length,
      randomised,
      unsold,
      bids: input.bids.length,
      spent,
      durationMin,
      averagePrice: sales.length ? round2(spent / sales.length) : null,
    },
    topSigning: top ? { player: player(top.playerId), team: team(top.teamId), price: top.price, bids: lotCount(top.playerId) } : null,
    mostCompetitive: busiest
      ? {
          player: player(busiest.lot.playerId),
          team: busiestSale ? team(busiestSale.teamId) : null,
          bids: busiest.lot.bids.length,
          clubs: busiest.clubs,
          startPrice: typeof busiestAp?.starting_bid === 'number' ? busiestAp.starting_bid : null,
          price: busiestSale ? busiestSale.price : null,
        }
      : null,
    biggestSpender: spender
      ? {
          team: team(spender.id),
          spent: spender.spent,
          signings: spender.signings,
          purse: purseOf(spender.id),
          share: spent > 0 ? round2(spender.spent / spent) : null,
        }
      : null,
    mostActive: active ? { team: team(active.teamId), bids: active.bids, lotsBidOn: active.lots } : null,
    rivalry: rival ? { a: team(rival.a), b: team(rival.b), lots: rival.lots, bidsBetween: rival.bids } : null,
    bargain: cheap && sales.length >= 2 ? { player: player(cheap.playerId), team: team(cheap.teamId), price: cheap.price } : null,
    biggestJump: jump ? { player: player(jump.playerId), team: team(jump.teamId), from: jump.from, to: jump.to } : null,
    longestLot: longest
      ? {
          player: player(longest.playerId),
          team: saleByPlayer.has(longest.playerId) ? team(saleByPlayer.get(longest.playerId)!.teamId) : null,
          seconds: longest.seconds,
        }
      : null,
    quickestSale: quickest
      ? { player: player(quickest.sale.playerId), team: team(quickest.sale.teamId), seconds: quickest.seconds, price: quickest.sale.price }
      : null,
    squads: squads.map(s => ({
      team: team(s.id),
      signings: s.signings,
      spent: s.spent,
      topBuy: s.top ? { player: player(s.top.playerId), price: s.top.price } : null,
    })),
  };
}
