/**
 * Pure model of the tournament dashboard screens (docs/design/TOURNAMENT_FORMAT.md section 5):
 * new-pick detection for the live draws, the draw state "as the board should show it" while picks
 * are still waiting to be revealed, pick labels (slot, forced), slot / tie wording, the bracket
 * from the match graph, the podium and the matches panel buckets. No React, unit tested
 * (visuals/__tests__/model.test.ts).
 */
import type {
  DrawState,
  FormatConfig,
  GroupDrawPick,
  GroupDrawState,
  KnockoutDrawPick,
  KnockoutDrawState,
  KnockoutTie,
  SlotLabel,
  StageBoardProps,
} from '@/lib/tournament/format/contract';

export type AnyDrawPick = GroupDrawPick | KnockoutDrawPick;
export type BoardMatch = StageBoardProps['matches'][number];

export const isGroupPick = (p: AnyDrawPick): p is GroupDrawPick => 'group_id' in p;
export const isGroupDraw = (s: DrawState | null | undefined): s is GroupDrawState => s?.kind === 'group_draw';
export const isKnockoutDraw = (s: DrawState | null | undefined): s is KnockoutDrawState => s?.kind === 'knockout_draw';

const bySeq = <T extends { seq: number }>(a: T, b: T) => a.seq - b.seq;

/* ------------------------------------------------------------------ new picks */

/**
 * Stable identity of a draw pick: the draw's kind and start plus seq and team (an undone pick redrawn
 * with the same seq but another team is a new pick).
 */
export const drawPickKey = (state: Pick<DrawState, 'kind' | 'started_at'>, pick: Pick<AnyDrawPick, 'seq' | 'team_id'>): string =>
  `${state.kind}@${state.started_at}#${pick.seq}:${pick.team_id}`;

/** Picks older than this (by `at`) when first seen are not animated (a tab waking from sleep). */
export const STALE_DRAW_PICK_MS = 2 * 60_000;

export interface DrawPickDetection {
  seen: Set<string>;
  /** Picks to reveal, by seq ascending. */
  fresh: AnyDrawPick[];
}

/**
 * Diff the draw against the keys seen so far. `seen === null` is the first loaded snapshot: all
 * picks present are marked seen and none is fresh (a reload never replays a pick). Stale picks are
 * marked seen without a reveal.
 */
export function detectNewDrawPicks(seen: ReadonlySet<string> | null, state: DrawState | null, now = Date.now()): DrawPickDetection {
  const picks: AnyDrawPick[] = state ? [...(state.picks as AnyDrawPick[])].sort(bySeq) : [];
  if (seen === null) return { seen: new Set(state ? picks.map(p => drawPickKey(state, p)) : []), fresh: [] };
  if (!state || !picks.length) return { seen: seen as Set<string>, fresh: [] };
  const next = new Set(seen);
  const fresh: AnyDrawPick[] = [];
  for (const p of picks) {
    const k = drawPickKey(state, p);
    if (next.has(k)) continue;
    next.add(k);
    const at = Date.parse(p.at);
    if (Number.isFinite(at) && now - at > STALE_DRAW_PICK_MS) continue;
    fresh.push(p);
  }
  return { seen: fresh.length || next.size !== seen.size ? next : (seen as Set<string>), fresh };
}

/* ------------------------------------------------------------------ group draw */

/** Index into `pots` of a pick's pot (`pot` is 1-based: "pot 1 first"; 0 is read as the first pot). */
export const potIndexOf = (pot: number) => Math.max(0, Math.floor(pot) - 1);

/** Positions per group (teams in the draw / groups, rounded up). */
export function groupSizeOf(state: GroupDrawState): number {
  const total = state.picks.length + state.pots.reduce((n, p) => n + p.length, 0);
  return Math.max(1, Math.ceil(total / Math.max(1, state.groups.length)));
}

/** Teams in the whole draw. */
export const drawTotal = (state: DrawState): number =>
  state.kind === 'group_draw'
    ? state.picks.length + state.pots.reduce((n, p) => n + p.length, 0)
    : state.mode === 'fixed'
      ? Math.max(state.picks.length, Object.keys(state.qualifiers).length)
      : state.picks.length + state.winnersPot.length + state.runnersPot.length;

export interface GroupPickInfo {
  groupName: string;
  position: number;
  /** 1-based pot number and how many pots the draw has. */
  pot: number;
  pots: number;
  /** Balls in the pot when this one was drawn (1 = forced). */
  ballsBefore: number;
  /** The team was the last ball of its pot: "automatically to Group X". */
  forced: boolean;
  /** Its group had one free position left. */
  forcedPosition: boolean;
  /** 1-based number of the pick and the draw's total. */
  number: number;
  total: number;
}

export function groupPickInfo(state: GroupDrawState, pick: GroupDrawPick): GroupPickInfo {
  const pi = potIndexOf(pick.pot);
  const later = state.picks.filter(p => potIndexOf(p.pot) === pi && p.seq > pick.seq).length;
  const ballsBefore = (state.pots[pi]?.length ?? 0) + later + 1;
  const size = groupSizeOf(state);
  const inGroupBefore = state.picks.filter(p => p.group_id === pick.group_id && p.seq < pick.seq).length;
  const sorted = [...state.picks].sort(bySeq);
  return {
    groupName: pick.group_name,
    position: pick.position,
    pot: pi + 1,
    pots: Math.max(state.pots.length, pi + 1),
    ballsBefore,
    forced: ballsBefore <= 1,
    forcedPosition: size - inGroupBefore <= 1,
    number: sorted.findIndex(p => p.seq === pick.seq) + 1 || state.picks.length,
    total: drawTotal(state),
  };
}

/* ------------------------------------------------------------------ knockout draw */

/** Group letter of a standings slot: "1A" -> "A", "2B" -> "B" (null when not a group slot). */
export function groupOfSlot(slot: SlotLabel): string | null {
  const m = /^(\d+)([A-Za-z]+)$/.exec(slot);
  return m ? m[2].toUpperCase() : null;
}

/** Rank of a standings slot: "1A" -> 1. */
export function rankOfSlot(slot: SlotLabel): number | null {
  const m = /^(\d+)[A-Za-z]+$/.exec(slot);
  return m ? Number(m[1]) : null;
}

export interface KnockoutPickInfo {
  tie: string;
  side: 'home' | 'away';
  slot: SlotLabel;
  /** Qualifiers still in the pot the ball came from (before the pick). */
  ballsBefore: number;
  /** Only one possible qualifier (last ball, or the same-group rule): "automatically". */
  forced: boolean;
  /** Fixed bracket: the pairing comes from the format, not the draw. */
  fixed: boolean;
  number: number;
  total: number;
}

/**
 * Replays the knockout draw up to `pick` to tell how many qualifiers it was drawn from and whether
 * it was forced. Home sides come from the group winners, away sides from the other qualifiers; with
 * `avoidSameGroup` an away side never comes from its home side's group.
 */
export function knockoutPickInfo(state: KnockoutDrawState, pick: KnockoutDrawPick, avoidSameGroup = true): KnockoutPickInfo {
  const sorted = [...state.picks].sort(bySeq);
  const number = sorted.findIndex(p => p.seq === pick.seq) + 1 || sorted.length;
  const total = drawTotal(state);
  const base = { tie: pick.tie, side: pick.side, slot: pick.slot, number, total, fixed: state.mode === 'fixed' };
  if (state.mode === 'fixed') return { ...base, ballsBefore: 1, forced: false };
  const slots = Object.keys(state.qualifiers);
  const winners = slots.filter(s => rankOfSlot(s) === 1);
  const others = slots.filter(s => rankOfSlot(s) !== 1);
  const before = sorted.filter(p => p.seq < pick.seq);
  const used = new Set(before.map(p => p.slot));
  let pool = (pick.side === 'home' ? winners : others).filter(s => !used.has(s));
  const ballsBefore = Math.max(1, pool.length);
  if (pick.side === 'away' && avoidSameGroup) {
    const home = before.find(p => p.tie === pick.tie && p.side === 'home');
    const g = home ? groupOfSlot(home.slot) : null;
    const allowed = g ? pool.filter(s => groupOfSlot(s) !== g) : pool;
    if (allowed.length) pool = allowed;
  }
  return { ...base, ballsBefore, forced: pool.length <= 1 };
}

/* ------------------------------------------------------------------ the draw as the board shows it */

/**
 * The draw without the picks still waiting for their reveal (`hidden` keys): their teams go back to
 * their pots and their slots are empty again, so the board never shows a pick before its ball is
 * opened. Returns the same object when nothing is hidden.
 */
export function rewindDraw<S extends DrawState>(state: S, hidden: ReadonlySet<string>): S {
  if (!hidden.size) return state;
  const isHidden = (p: AnyDrawPick) => hidden.has(drawPickKey(state, p));
  const gone = (state.picks as AnyDrawPick[]).filter(isHidden).sort(bySeq);
  if (!gone.length) return state;
  if (state.kind === 'group_draw') {
    const s = state as GroupDrawState;
    const pots = s.pots.map(p => [...p]);
    for (const p of gone as GroupDrawPick[]) {
      const i = potIndexOf(p.pot);
      while (pots.length <= i) pots.push([]);
      if (!pots[i].includes(p.team_id)) pots[i].push(p.team_id);
    }
    const first = gone[0] as GroupDrawPick;
    const gi = s.groups.findIndex(g => g.id === first.group_id);
    return {
      ...s,
      pots,
      picks: s.picks.filter(p => !isHidden(p)),
      next_group_index: gi >= 0 ? gi : s.next_group_index,
      done: false,
    } as S;
  }
  const s = state as KnockoutDrawState;
  const winnersPot = [...s.winnersPot];
  const runnersPot = [...s.runnersPot];
  const ties: KnockoutTie[] = s.ties.map(t => ({ ...t }));
  for (const p of gone as KnockoutDrawPick[]) {
    const tie = ties.find(t => t.code === p.tie);
    if (tie && tie[p.side]?.team_id === p.team_id) tie[p.side] = null;
    if (s.mode === 'drawn') {
      const pot = rankOfSlot(p.slot) === 1 ? winnersPot : runnersPot;
      if (!pot.includes(p.slot)) pot.push(p.slot);
    }
  }
  return { ...s, winnersPot, runnersPot, ties, picks: s.picks.filter(p => !isHidden(p)), done: false } as S;
}

export interface GroupBoardModel {
  groups: { id: string; name: string; slots: (string | null)[] }[];
  /** Teams still to draw, per pot (pot 1 first). */
  pots: string[][];
  next: { id: string; name: string } | null;
  made: number;
  total: number;
  size: number;
}

export function groupBoardOf(state: GroupDrawState): GroupBoardModel {
  const size = groupSizeOf(state);
  const groups = state.groups.map(g => {
    const slots: (string | null)[] = Array.from({ length: size }, () => null);
    for (const p of state.picks) if (p.group_id === g.id && p.position >= 1 && p.position <= size) slots[p.position - 1] = p.team_id;
    return { id: g.id, name: g.name, slots };
  });
  const left = state.pots.reduce((n, p) => n + p.length, 0);
  const next = state.done || left === 0 ? null : (state.groups[state.next_group_index % Math.max(1, state.groups.length)] ?? null);
  return { groups, pots: state.pots, next, made: state.picks.length, total: drawTotal(state), size };
}

export interface KnockoutBoardModel {
  ties: KnockoutTie[];
  winnersPot: SlotLabel[];
  runnersPot: SlotLabel[];
  next: { tie: string; side: 'home' | 'away' } | null;
  made: number;
  total: number;
}

export function knockoutBoardOf(state: KnockoutDrawState): KnockoutBoardModel {
  let next: KnockoutBoardModel['next'] = null;
  if (!state.done) {
    for (const t of state.ties) {
      if (!t.home) {
        next = { tie: t.code, side: 'home' };
        break;
      }
      if (!t.away) {
        next = { tie: t.code, side: 'away' };
        break;
      }
    }
  }
  return { ties: state.ties, winnersPot: state.winnersPot, runnersPot: state.runnersPot, next, made: state.picks.length, total: drawTotal(state) };
}

/* ------------------------------------------------------------------ wording */

/** "1A" -> "Winner Group A", "2B" -> "Runner-up Group B", "W:SF1" -> "Winner SF1", "L:SF2" -> "Loser SF2". */
export function slotText(slot: SlotLabel | null | undefined): string {
  if (!slot) return 'To be decided';
  const feed = /^([WL]):(.+)$/.exec(slot);
  if (feed) return `${feed[1] === 'W' ? 'Winner' : 'Loser'} ${feed[2]}`;
  const st = /^(\d+)([A-Za-z]+)$/.exec(slot);
  if (st) {
    const r = Number(st[1]);
    const g = st[2].toUpperCase();
    return r === 1 ? `Winner Group ${g}` : r === 2 ? `Runner-up Group ${g}` : `${ordinal(r)} Group ${g}`;
  }
  const pos = /^([A-Za-z]+)(\d+)$/.exec(slot);
  if (pos) return `Group ${pos[1].toUpperCase()} · ${pos[2]}`;
  return slot;
}

/** Short form: "W:SF1" -> "W SF1"; standings slots stay ("1A"). */
export const slotShort = (slot: SlotLabel | null | undefined): string => (slot ?? '').replace(':', ' ');

export function ordinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
}

/** Match code -> the round's name: "SF1" -> "Semi-final 1", "F" -> "Final", "3P" -> "Losers' final". */
export function tieName(code: string | null | undefined): string {
  const c = (code ?? '').toUpperCase();
  if (c === 'F') return 'Final';
  if (c === '3P') return "Losers' final";
  const m = /^(R\d+|QF|SF)-?(\d+)$/.exec(c);
  if (m) {
    const n = m[2];
    if (m[1] === 'SF') return `Semi-final ${n}`;
    if (m[1] === 'QF') return `Quarter-final ${n}`;
    return `Round of ${m[1].slice(1)} · ${n}`;
  }
  const g = /^G-([A-Z]+)-(\d+)$/.exec(c);
  if (g) return `Group ${g[1]} · Match ${g[2]}`;
  return code ?? '';
}

/** First knockout round reached by `n` qualifiers: 4 -> "semi-finals". */
export function firstRoundWord(n: number): string {
  if (n <= 2) return 'final';
  if (n <= 4) return 'semi-finals';
  if (n <= 8) return 'quarter-finals';
  return 'knockout rounds';
}

/* ------------------------------------------------------------------ matches */

/** The winner of a finished match: winner_team_id, else the score, else the penalties. */
export function matchWinner(m: BoardMatch): string | null {
  if (m.winner_team_id) return m.winner_team_id;
  if (m.status !== 'completed' || !m.home_team_id || !m.away_team_id) return null;
  if (m.home_score !== m.away_score) return m.home_score > m.away_score ? m.home_team_id : m.away_team_id;
  if (m.home_pens != null && m.away_pens != null && m.home_pens !== m.away_pens) return m.home_pens > m.away_pens ? m.home_team_id : m.away_team_id;
  return null;
}

export function matchLoser(m: BoardMatch): string | null {
  const w = matchWinner(m);
  if (!w) return null;
  return w === m.home_team_id ? m.away_team_id : m.home_team_id;
}

const ROUND_ORDER = ['R64', 'R32', 'R16', 'QF', 'SF', 'F'] as const;
const ROUND_LABEL: Record<(typeof ROUND_ORDER)[number], string> = {
  R64: 'Round of 64',
  R32: 'Round of 32',
  R16: 'Round of 16',
  QF: 'Quarter-finals',
  SF: 'Semi-finals',
  F: 'Final',
};
const STAGE_ROUND: Record<string, (typeof ROUND_ORDER)[number]> = { quarter_final: 'QF', semi_final: 'SF', final: 'F' };

function roundOf(m: BoardMatch): (typeof ROUND_ORDER)[number] | '3P' | null {
  const c = (m.code ?? '').toUpperCase();
  if (c === '3P' || m.stage === 'third_place') return '3P';
  if (c === 'F') return 'F';
  const r = /^(R64|R32|R16|QF|SF)-?\d+$/.exec(c);
  if (r) return r[1] as (typeof ROUND_ORDER)[number];
  return STAGE_ROUND[m.stage] ?? null;
}

/** Round of a knockout round with `n` matches. */
function roundPrefixFor(n: number): (typeof ROUND_ORDER)[number] {
  return n <= 1 ? 'F' : n <= 2 ? 'SF' : n <= 4 ? 'QF' : n <= 8 ? 'R16' : n <= 16 ? 'R32' : 'R64';
}
const codeFor = (prefix: (typeof ROUND_ORDER)[number], i: number) =>
  prefix === 'F' ? 'F' : prefix.startsWith('R') ? `${prefix}-${i + 1}` : `${prefix}${i + 1}`;

const codeNum = (code: string | null) => Number(/(\d+)$/.exec(code ?? '')?.[1] ?? 0);

export interface BracketModel {
  rounds: { key: string; label: string; matches: BoardMatch[] }[];
  third: BoardMatch | null;
  /** True when built from placeholders (no knockout match exists yet). */
  placeholder: boolean;
}

const placeholderMatch = (code: string, stage: string, home: SlotLabel, away: SlotLabel, extra: Partial<BoardMatch> = {}): BoardMatch => ({
  id: `ph-${code}`,
  code,
  stage,
  status: 'scheduled',
  home_team_id: null,
  away_team_id: null,
  home_source: home,
  away_source: away,
  home_score: 0,
  away_score: 0,
  home_pens: null,
  away_pens: null,
  scheduled_at: null,
  venue: null,
  winner_team_id: null,
  ...extra,
});

/**
 * Knockout rounds from the match graph (R16 -> QF -> SF -> F, the losers' final apart). Before the
 * knockout matches exist: the knockout draw's ties (with their teams once drawn), else the format's
 * crossover (A1 v B2, B1 v A2) as placeholders.
 */
export function bracketOf(
  matches: BoardMatch[],
  format: Pick<FormatConfig, 'groups' | 'advancePerGroup' | 'thirdPlace'>,
  state: DrawState | null,
): BracketModel {
  const ko = matches.filter(m => roundOf(m) !== null);
  if (ko.length) {
    const rounds = ROUND_ORDER.map(key => ({
      key,
      label: ROUND_LABEL[key],
      matches: ko.filter(m => roundOf(m) === key).sort((a, b) => codeNum(a.code) - codeNum(b.code)),
    })).filter(r => r.matches.length);
    return { rounds, third: ko.find(m => roundOf(m) === '3P') ?? null, placeholder: false };
  }
  let first: BoardMatch[];
  if (isKnockoutDraw(state) && state.ties.length) {
    first = state.ties.map(t =>
      placeholderMatch(t.code, 'semi_final', t.home?.slot ?? '', t.away?.slot ?? '', {
        home_team_id: t.home?.team_id ?? null,
        away_team_id: t.away?.team_id ?? null,
        home_source: t.home?.slot ?? null,
        away_source: t.away?.slot ?? null,
      }),
    );
  } else {
    const letters = Array.from({ length: Math.max(1, format.groups) }, (_, i) => String.fromCharCode(65 + i));
    const pairs: [string, string][] = [];
    if (format.advancePerGroup >= 2) letters.forEach((g, i) => pairs.push([`1${g}`, `2${letters[(i + 1) % letters.length]}`]));
    else for (let i = 0; i + 1 < letters.length; i += 2) pairs.push([`1${letters[i]}`, `1${letters[i + 1]}`]);
    const prefix = roundPrefixFor(pairs.length);
    first = pairs.map(([h, a], i) => placeholderMatch(codeFor(prefix, i), 'semi_final', h, a));
  }
  const rounds: BracketModel['rounds'] = [];
  let cur = first;
  let prefix = roundPrefixFor(cur.length);
  while (cur.length) {
    rounds.push({ key: prefix, label: ROUND_LABEL[prefix], matches: cur });
    if (cur.length === 1) break;
    const nextLen = Math.ceil(cur.length / 2);
    const nextPrefix = roundPrefixFor(nextLen);
    const nextRound: BoardMatch[] = [];
    for (let i = 0; i < nextLen; i++) {
      const a = cur[i * 2];
      const b = cur[i * 2 + 1];
      nextRound.push(placeholderMatch(codeFor(nextPrefix, i), nextPrefix === 'F' ? 'final' : 'semi_final', `W:${a.code}`, b ? `W:${b.code}` : ''));
    }
    cur = nextRound;
    prefix = nextPrefix;
  }
  const semis = rounds.find(r => r.key === 'SF');
  const third =
    format.thirdPlace && semis && semis.matches.length === 2
      ? placeholderMatch('3P', 'third_place', `L:${semis.matches[0].code}`, `L:${semis.matches[1].code}`)
      : null;
  return { rounds, third, placeholder: true };
}

export interface Podium {
  champion: string | null;
  runnerUp: string | null;
  third: string | null;
}

/** Champion and runner-up from the final, third from the losers' final. */
export function podiumOf(matches: BoardMatch[]): Podium {
  const final = matches.find(m => roundOf(m) === 'F');
  const third = matches.find(m => roundOf(m) === '3P');
  return {
    champion: final ? matchWinner(final) : null,
    runnerUp: final ? matchLoser(final) : null,
    third: third ? matchWinner(third) : null,
  };
}

export interface MatchBuckets {
  live: BoardMatch[];
  next: BoardMatch[];
  recent: BoardMatch[];
}

const time = (m: BoardMatch) => (m.scheduled_at ? Date.parse(m.scheduled_at) : Number.POSITIVE_INFINITY);

/** Live matches, the next ones by kick-off, the latest results first. */
export function matchBuckets(matches: BoardMatch[], limits: { next?: number; recent?: number } = {}): MatchBuckets {
  const live = matches.filter(m => m.status === 'live').sort((a, b) => time(a) - time(b));
  const next = matches
    .filter(m => m.status === 'scheduled' || m.status === 'postponed')
    .sort((a, b) => time(a) - time(b) || codeNum(a.code) - codeNum(b.code))
    .slice(0, limits.next ?? 4);
  const recent = matches
    .filter(m => m.status === 'completed')
    .sort((a, b) => {
      const ta = a.scheduled_at ? Date.parse(a.scheduled_at) : 0;
      const tb = b.scheduled_at ? Date.parse(b.scheduled_at) : 0;
      return tb - ta;
    })
    .slice(0, limits.recent ?? 3);
  return { live, next, recent };
}

/** "14:30" in the viewer's clock (null when no kick-off time). */
export function kickOff(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export type StandingRow = StageBoardProps['standings'][string][number];

/** Standings of a group, or zero rows in draw order before any match. */
export function tableOf(group: StageBoardProps['groups'][number], standings: StageBoardProps['standings'], advance: number): StandingRow[] {
  const rows = standings[group.id];
  if (rows && rows.length) return [...rows].sort((a, b) => a.rank - b.rank);
  return [...group.teams]
    .sort((a, b) => a.position - b.position)
    .map((t, i) => ({ team_id: t.team_id, played: 0, won: 0, drawn: 0, lost: 0, gf: 0, ga: 0, gd: 0, points: 0, rank: i + 1, qualifies: i < advance }));
}
