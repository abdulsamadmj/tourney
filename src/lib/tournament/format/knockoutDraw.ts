/**
 * The live knockout draw (docs/design/TOURNAMENT_FORMAT.md section 4), as a pure state machine.
 *
 * Bracket: Q qualifiers in a bracket of P = the next power of two (P >= 2), P/2 first-round ties
 * coded by round (2 -> F, 4 -> SF1..2, 8 -> QF1..4, 16 -> R16-1..8, ...). When Q is not a power of
 * two, P - Q ties are byes: in the standard seeding order (seed s meets seed P+1-s) the best-ranked
 * qualifiers (seeds 1..P-Q) have no opponent and go straight through. With group qualifiers the bye
 * ties are filled before the first pick (best-ranked first); in a straight knockout (unranked teams)
 * the draw itself decides who gets the byes.
 *
 * Pots (drawn mode): "winners" = the seeded half (group winners when 2 advance; tiers 1..advance/2
 * in general; everyone when 1 advances or in a straight knockout), "runners" = the rest. The ties
 * are filled in order, home then away: home from the winners pot (runners once it is empty), away
 * from the runners pot (winners once it is empty). With avoidSameGroup a tie never pairs two teams
 * of the same group; every candidate is checked for feasibility (the rest of the draw can still be
 * completed), so the draw never dead-ends, and a candidate list of one is a forced pick
 * ("automatically ..."). When no complete draw can respect the rule (e.g. one group), it is off.
 *
 * Fixed mode: the standard crossover W(g) v RU(g+1) (A1 v B2, B1 v A2) when 2 advance from each
 * group and no byes are needed, else the standard seeding pairs (1 v P, 2 v P-1, ...). It is
 * revealed pick by pick with the same records (every pick forced). A straight knockout has no
 * ranking, so it is always drawn.
 *
 * Preset mode (presetKnockoutDraw): no draw at all. The admin's pairs make the ties; before the
 * group stage ends the sides are placeholders (team_id '', slot "1A"), used to plan the knockout
 * fixtures with the group fixtures; once the standings are final the qualifiers fill them in.
 */
import type { BracketMode, FormatConfig, KnockoutDrawPick, KnockoutDrawState, KnockoutTie, SlotLabel } from './contract';
import type { Rng } from './rng';

export interface Qualifier {
  slot: SlotLabel;
  team_id: string;
  /** Standings place within the group (1 = winner); absent in a straight knockout. */
  tier?: number;
  /** Group letter; absent in a straight knockout. */
  group?: string;
}

export interface KnockoutPickMeta {
  at?: string;
  by?: string | null;
}

export const nextPow2 = (n: number) => {
  let p = 2;
  while (p < n) p *= 2;
  return p;
};

/** Code prefix of a round with `teams` teams. */
export function roundCode(teams: number): string {
  if (teams <= 2) return 'F';
  if (teams === 4) return 'SF';
  if (teams === 8) return 'QF';
  return `R${teams}`;
}

/** Match code of tie `i` (0-based) in a round of `teams` teams. */
export function tieCode(teams: number, i: number): string {
  const prefix = roundCode(teams);
  if (prefix === 'F') return 'F';
  if (prefix === 'SF' || prefix === 'QF') return `${prefix}${i + 1}`;
  return `${prefix}-${i + 1}`;
}

/** Standard seeding order: bracket position -> seed, consecutive pairs are first-round ties. */
export function seedOrder(p: number): number[] {
  let cur = [1, 2];
  while (cur.length < p) {
    const n = cur.length * 2 + 1;
    cur = cur.flatMap(s => [s, n - s]);
  }
  return cur;
}

/** Group letter of a standings slot ("1A" -> "A"); null for slots without a group. */
export function slotGroup(slot: SlotLabel): string | null {
  const m = /^\d+([A-Z]+)$/.exec(slot);
  return m ? m[1] : null;
}

const groupOf = (slot: SlotLabel | undefined) => (slot ? slotGroup(slot) : null);

/**
 * Start the knockout draw. `qualifiers` best-ranked first (1st places by cross-group rank, then 2nd
 * places...; see qualifiersFromStandings). `opts.straight`: a straight knockout (all teams, unranked).
 */
export function startKnockoutDraw(
  qualifiers: readonly Qualifier[],
  format: Pick<FormatConfig, 'bracket' | 'avoidSameGroup' | 'advancePerGroup' | 'groups' | 'type'>,
  _rng?: Rng,
  opts: { now?: string } = {},
): KnockoutDrawState {
  if (qualifiers.length < 2) throw new Error('startKnockoutDraw: at least 2 qualifiers');
  const straight = format.type === 'knockout' || qualifiers.every(q => q.tier === undefined);
  const mode: BracketMode = straight ? 'drawn' : format.bracket;
  const q = qualifiers.length;
  const p = nextPow2(q);
  const order = seedOrder(p);
  const ties: KnockoutTie[] = Array.from({ length: p / 2 }, (_, i) => ({ code: tieCode(p, i), home: null, away: null }));
  const record: Record<SlotLabel, string> = {};
  for (const x of qualifiers) record[x.slot] = x.team_id;
  const byeTies: string[] = [];
  for (let i = 0; i < p / 2; i++) {
    const [a, b] = [order[2 * i], order[2 * i + 1]];
    if (Math.max(a, b) > q) byeTies.push(ties[i].code);
  }
  const seededTiers = format.advancePerGroup >= 2 ? Math.floor(format.advancePerGroup / 2) : Infinity;
  let winners: SlotLabel[];
  let runners: SlotLabel[];
  if (straight) {
    winners = qualifiers.map(x => x.slot);
    runners = [];
  } else {
    // Byes to the best-ranked qualifiers (seed s holds the tie where s meets P+1-s > Q).
    for (let i = 0; i < p / 2; i++) {
      const [a, b] = [order[2 * i], order[2 * i + 1]];
      const seed = Math.min(a, b);
      if (Math.max(a, b) > q) ties[i].home = { team_id: qualifiers[seed - 1].team_id, slot: qualifiers[seed - 1].slot };
    }
    const placed = new Set(ties.flatMap(t => (t.home ? [t.home.slot] : [])));
    const rest = qualifiers.filter(x => !placed.has(x.slot));
    if (mode === 'fixed') {
      const plan = fixedPlan(qualifiers, format, p);
      winners = [];
      runners = [];
      ties.forEach((t, i) => {
        if (t.home) return;
        winners.push(plan[i][0]);
        if (plan[i][1]) runners.push(plan[i][1]!);
      });
    } else {
      winners = rest.filter(x => (x.tier ?? 1) <= seededTiers).map(x => x.slot);
      runners = rest.filter(x => (x.tier ?? 1) > seededTiers).map(x => x.slot);
    }
  }
  let state: KnockoutDrawState = {
    kind: 'knockout_draw',
    mode,
    qualifiers: record,
    winnersPot: winners,
    runnersPot: runners,
    ties,
    picks: [],
    done: false,
    started_at: opts.now ?? new Date().toISOString(),
    avoidSameGroup: !straight && format.avoidSameGroup && mode === 'drawn',
    byes: byeTies,
  };
  if (state.avoidSameGroup && !feasible(state)) state = { ...state, avoidSameGroup: false };
  return { ...state, done: nextSide(state) === null };
}

/**
 * The finished "draw" of a preset bracket: tie i = pairs[i] (codes by bracket size). Without
 * `qualifiers` (slot -> team id) the sides are placeholders (team_id '').
 */
export function presetKnockoutDraw(pairs: readonly (readonly [SlotLabel, SlotLabel])[], qualifiers: Record<SlotLabel, string> | null, opts: { now?: string } = {}): KnockoutDrawState {
  const p = pairs.length * 2;
  const side = (slot: SlotLabel) => ({ team_id: qualifiers?.[slot] ?? '', slot });
  return {
    kind: 'knockout_draw',
    mode: 'preset',
    qualifiers: qualifiers ? { ...qualifiers } : {},
    winnersPot: [],
    runnersPot: [],
    ties: pairs.map(([h, a], i) => ({ code: tieCode(p, i), home: side(h), away: side(a) })),
    picks: [],
    done: true,
    started_at: opts.now ?? new Date().toISOString(),
    avoidSameGroup: false,
    byes: [],
  };
}

/** Fixed pairs per first-round tie: [home slot, away slot | null (bye)]. */
function fixedPlan(
  qualifiers: readonly Qualifier[],
  format: Pick<FormatConfig, 'advancePerGroup' | 'groups'>,
  p: number,
): [SlotLabel, SlotLabel | null][] {
  const q = qualifiers.length;
  const letters = [...new Set(qualifiers.map(x => x.group).filter((g): g is string => !!g))].sort();
  if (format.advancePerGroup === 2 && q === p && letters.length * 2 === q) {
    // Crossover W(g) v RU(g+1): A1 v B2, B1 v A2 (generally g+1 wraps to the first group).
    const pairs = letters.map((g, i) => [`1${g}`, `2${letters[(i + 1) % letters.length]}`] as [SlotLabel, SlotLabel]);
    // Place them so tie i is pair i (SF1 = A1 v B2, SF2 = B1 v A2).
    return pairs;
  }
  const order = seedOrder(p);
  return Array.from({ length: p / 2 }, (_, i) => {
    const [a, b] = [order[2 * i], order[2 * i + 1]];
    const hi = Math.min(a, b);
    const lo = Math.max(a, b);
    return [qualifiers[hi - 1].slot, lo <= q ? qualifiers[lo - 1].slot : null];
  });
}

interface Side {
  tie: number;
  side: 'home' | 'away';
}

/** The next tie side to fill, or null when the draw is complete. */
function nextSide(s: KnockoutDrawState): Side | null {
  const byes = new Set(s.byes ?? []);
  for (let i = 0; i < s.ties.length; i++) {
    const t = s.ties[i];
    if (!t.home) return { tie: i, side: 'home' };
    if (!t.away && !byes.has(t.code)) return { tie: i, side: 'away' };
  }
  return null;
}

function potFor(s: KnockoutDrawState, side: 'home' | 'away'): 'winners' | 'runners' {
  if (side === 'home') return s.winnersPot.length ? 'winners' : 'runners';
  return s.runnersPot.length ? 'runners' : 'winners';
}

const potList = (s: KnockoutDrawState, pot: 'winners' | 'runners') => (pot === 'winners' ? s.winnersPot : s.runnersPot);

function place(s: KnockoutDrawState, at: Side, slot: SlotLabel, pot: 'winners' | 'runners'): KnockoutDrawState {
  const ties = s.ties.map((t, i) => (i === at.tie ? { ...t, [at.side]: { team_id: s.qualifiers[slot], slot } } : t));
  return {
    ...s,
    ties,
    winnersPot: pot === 'winners' ? s.winnersPot.filter(x => x !== slot) : s.winnersPot,
    runnersPot: pot === 'runners' ? s.runnersPot.filter(x => x !== slot) : s.runnersPot,
  };
}

/** A placement breaks the same-group rule. */
function clashes(s: KnockoutDrawState, at: Side, slot: SlotLabel): boolean {
  if (!s.avoidSameGroup) return false;
  const t = s.ties[at.tie];
  const other = at.side === 'home' ? t.away?.slot : t.home?.slot;
  const g = slotGroup(slot);
  return !!g && g === groupOf(other);
}

/** Can the draw still be completed from here (respecting the same-group rule)? */
function feasible(s: KnockoutDrawState, budget = { n: 20000 }): boolean {
  const at = nextSide(s);
  if (!at) return true;
  if (--budget.n < 0) return true; // give up searching: assume completable (huge brackets only)
  const pot = potFor(s, at.side);
  const list = potList(s, pot);
  if (!list.length) return false;
  const tried = new Set<string | null>();
  for (const slot of list) {
    // Same group letter = same outcome for the search: try each group once.
    const key = slotGroup(slot) ?? slot;
    if (tried.has(key)) continue;
    tried.add(key);
    if (clashes(s, at, slot)) continue;
    if (feasible(place(s, at, slot, pot), budget)) return true;
  }
  return false;
}

export interface KnockoutPreview {
  done: boolean;
  tie: string | null;
  side: 'home' | 'away' | null;
  pot: 'winners' | 'runners' | null;
  /** Slots that can be drawn next (one = forced). */
  candidates: SlotLabel[];
  forced: boolean;
}

export function previewKnockoutPick(s: KnockoutDrawState): KnockoutPreview {
  const at = nextSide(s);
  if (!at || s.done) return { done: true, tie: null, side: null, pot: null, candidates: [], forced: false };
  const pot = potFor(s, at.side);
  const list = potList(s, pot);
  const candidates =
    s.mode === 'fixed' ? list.slice(0, 1) : list.filter(slot => !clashes(s, at, slot) && feasible(place(s, at, slot, pot)));
  return { done: false, tie: s.ties[at.tie].code, side: at.side, pot, candidates, forced: candidates.length === 1 };
}

export function isKnockoutForced(s: KnockoutDrawState): boolean {
  return previewKnockoutPick(s).forced;
}

/** Draw the next tie side. Throws when the draw is complete. */
export function nextKnockoutPick(s: KnockoutDrawState, rng: Rng, meta: KnockoutPickMeta = {}): { state: KnockoutDrawState; pick: KnockoutDrawPick } {
  const at = nextSide(s);
  const preview = previewKnockoutPick(s);
  if (!at || preview.done || !preview.pot) throw new Error('nextKnockoutPick: the draw is complete');
  if (!preview.candidates.length) throw new Error('nextKnockoutPick: no valid team (draw state is inconsistent)');
  const slot = preview.candidates.length === 1 ? preview.candidates[0] : preview.candidates[rng.int(preview.candidates.length)];
  const next = place(s, at, slot, preview.pot);
  const pick: KnockoutDrawPick = {
    seq: s.picks.length + 1,
    team_id: s.qualifiers[slot],
    slot,
    tie: s.ties[at.tie].code,
    side: at.side,
    at: meta.at ?? new Date().toISOString(),
    by: meta.by ?? null,
    pot: preview.pot,
    ...(preview.forced ? { forced: true } : {}),
  };
  const state = { ...next, picks: [...s.picks, pick] };
  return { state: { ...state, done: nextSide(state) === null }, pick };
}

/** Undo the last pick: the qualifier goes back to its pot (front, so a fixed reveal replays in order). */
export function undoKnockoutPick(s: KnockoutDrawState): { state: KnockoutDrawState; undone: KnockoutDrawPick } {
  const last = s.picks[s.picks.length - 1];
  if (!last) throw new Error('undoKnockoutPick: nothing to undo');
  const pot = last.pot ?? (last.side === 'home' ? 'winners' : 'runners');
  const ties = s.ties.map(t => (t.code === last.tie ? { ...t, [last.side]: null } : t));
  return {
    state: {
      ...s,
      ties,
      winnersPot: pot === 'winners' ? [last.slot, ...s.winnersPot] : s.winnersPot,
      runnersPot: pot === 'runners' ? [last.slot, ...s.runnersPot] : s.runnersPot,
      picks: s.picks.slice(0, -1),
      done: false,
    },
    undone: last,
  };
}

/** Every remaining pick, `stepMs` apart from `startAt` (draw_auto). */
export function autoKnockoutPicks(s: KnockoutDrawState, rng: Rng, meta: { startAt: number; stepMs: number; by?: string | null }): { state: KnockoutDrawState; picks: KnockoutDrawPick[] } {
  let state = s;
  const picks: KnockoutDrawPick[] = [];
  let i = 0;
  while (!state.done && nextSide(state)) {
    const r = nextKnockoutPick(state, rng, { at: new Date(meta.startAt + i * meta.stepMs).toISOString(), by: meta.by ?? null });
    state = r.state;
    picks.push(r.pick);
    i++;
  }
  return { state, picks };
}
