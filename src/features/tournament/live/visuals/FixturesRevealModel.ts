/**
 * Pure model of the fixtures reveal ("fixture lotting", docs/design/MATCHDAY.md): when it plays (the
 * cue every screen derives from the live flow), what it shows (rounds of cards, or the knockout
 * rounds) and its timeline (ms from the start; a reloaded screen jumps to the beat at `now`). No
 * React, unit tested (visuals/__tests__/fixturesReveal.test.ts).
 *
 * Sync, no schema: the cue is the moment the flow last changed while in group_stage / league /
 * knockout (draw_end, the instant generator) or the admin's replay (op fixtures_replay, stored in
 * draw_state.fixtures_replay_at), and only while no match of that phase has started (a replay
 * always plays).
 */
import type { FormatConfig, StageBoardProps, TournamentFlow } from '@/lib/tournament/format/contract';
import { bracketOf, kickOff, tieName, type BoardMatch } from './model';

export type FixturesKind = 'group' | 'knockout';

/* ------------------------------------------------------------------ the cue */

export interface FixturesCue {
  kind: FixturesKind;
  /** Epoch ms the reveal started. */
  startedAt: number;
  /** Identity of this showing (a replay is a new one). */
  key: string;
  /** Started by the admin's replay (plays even after matches have started). */
  replay: boolean;
}

/** A cue older than this is never mounted (a tab waking hours later). */
export const FIXTURES_CUE_MAX_AGE_MS = 5 * 60_000;

const PLAYED = new Set(['live', 'completed']);
const isGroupMatch = (m: Pick<BoardMatch, 'stage'>) => m.stage === 'group';

/** The fixtures of a reveal kind, in kick-off order (code breaks ties). */
export function fixturesOf(kind: FixturesKind, matches: readonly BoardMatch[]): BoardMatch[] {
  const at = (m: BoardMatch) => (m.scheduled_at ? Date.parse(m.scheduled_at) || 0 : Number.MAX_SAFE_INTEGER);
  return matches
    .filter(m => (kind === 'group' ? isGroupMatch(m) : !isGroupMatch(m)))
    .sort((a, b) => at(a) - at(b) || (a.code ?? '').localeCompare(b.code ?? '', undefined, { numeric: true }));
}

/**
 * The reveal the live flow asks for, if any: group fixtures in group_stage / league, knockout matches
 * in knockout. Started at the flow's last change (draw_end) or the replay time, whichever is the
 * latest write; the automatic one only while none of those matches has started.
 */
export function fixturesCue(flow: Pick<TournamentFlow, 'stage' | 'updated_at' | 'draw_state'> | null | undefined, matches: readonly BoardMatch[]): FixturesCue | null {
  if (!flow) return null;
  const kind: FixturesKind | null = flow.stage === 'group_stage' || flow.stage === 'league' ? 'group' : flow.stage === 'knockout' ? 'knockout' : null;
  if (!kind) return null;
  const list = fixturesOf(kind, matches);
  if (!list.length) return null;
  const updated = Date.parse(flow.updated_at ?? '');
  const replayAt = Date.parse((flow.draw_state as { fixtures_replay_at?: string } | null)?.fixtures_replay_at ?? '');
  // The replay is the flow's latest write (same timestamp, or within a second of it).
  const replay = Number.isFinite(replayAt) && (!Number.isFinite(updated) || replayAt >= updated - 1000);
  const startedAt = replay ? replayAt : updated;
  if (!Number.isFinite(startedAt)) return null;
  if (!replay && list.some(m => PLAYED.has(m.status))) return null;
  return { kind, startedAt, key: `${kind}@${startedAt}`, replay };
}

/* ------------------------------------------------------------------ what it shows */

export interface FixtureCard {
  id: string;
  code: string | null;
  /** "Group A" / "Semi-final 1" / "Final". */
  label: string;
  home: string | null;
  away: string | null;
  homeSource: string | null;
  awaySource: string | null;
  /** "09:00" (viewer's clock) or null. */
  time: string | null;
  venue: string | null;
  at: string | null;
  final: boolean;
  third: boolean;
}

export interface FixtureBeat {
  key: string;
  /** "Round 1" / "Semi-finals" / "Final". */
  title: string;
  /** "09:00 – 10:30". */
  sub: string;
  cards: FixtureCard[];
}

export interface FixturesModel {
  kind: FixturesKind;
  beats: FixtureBeat[];
  /** Cards in reveal order (beats flattened). */
  cards: FixtureCard[];
  /** Knockout: the bracket's rounds of card ids (third place apart), for the board layout. */
  rounds: { key: string; label: string; ids: string[] }[];
  thirdId: string | null;
  /** "12 matches · 3 rounds". */
  summary: string;
  /** First kick-off ("09:00") or null. */
  from: string | null;
}

const letterOf = (name: string) => name.replace(/^group\s+/i, '').trim().toUpperCase() || name;

/**
 * Round of a group / league fixture from its code (codes run in round order per group:
 * G-A-1.. with floor(n/2) matches a round; L-1.. for a league table), or null.
 */
export function matchdayOf(code: string | null | undefined, groups: StageBoardProps['groups']): number | null {
  const c = (code ?? '').toUpperCase();
  const g = /^G-([A-Z]+)-(\d+)$/.exec(c);
  const l = /^L-(\d+)$/.exec(c);
  let n = 0;
  let k = 0;
  if (g) {
    const group = groups.find(x => letterOf(x.name) === g[1]);
    n = group?.teams.length ?? 0;
    k = Number(g[2]);
  } else if (l) {
    n = groups.reduce((s, x) => s + x.teams.length, 0);
    k = Number(l[1]);
  } else return null;
  const perDay = Math.floor(n / 2);
  if (perDay < 1 || k < 1) return null;
  return Math.ceil(k / perDay);
}

function cardOf(m: BoardMatch, label: string): FixtureCard {
  const c = (m.code ?? '').toUpperCase();
  return {
    id: m.id,
    code: m.code,
    label,
    home: m.home_team_id,
    away: m.away_team_id,
    homeSource: m.home_source,
    awaySource: m.away_source,
    time: kickOff(m.scheduled_at),
    venue: m.venue,
    at: m.scheduled_at,
    final: c === 'F' || m.stage === 'final',
    third: c === '3P' || m.stage === 'third_place',
  };
}

function span(cards: FixtureCard[]): string {
  const times = cards.map(c => c.time).filter((t): t is string => !!t);
  if (!times.length) return '';
  return times[0] === times[times.length - 1] ? times[0] : `${times[0]} – ${times[times.length - 1]}`;
}

const groupLabel = (code: string | null, league: boolean) => {
  if (league) return 'League';
  const g = /^G-([A-Z]+)-/i.exec(code ?? '');
  return g ? `Group ${g[1].toUpperCase()}` : 'Group stage';
};

/** The reveal's content: group (or league) rounds, or the knockout rounds. */
export function fixturesModel(
  kind: FixturesKind,
  matches: readonly BoardMatch[],
  groups: StageBoardProps['groups'],
  format: Pick<FormatConfig, 'type' | 'groups' | 'advancePerGroup' | 'thirdPlace'>,
): FixturesModel {
  const list = fixturesOf(kind, matches);
  const from = list.length ? kickOff(list[0].scheduled_at) : null;
  if (kind === 'group') {
    const league = format.type === 'league' || list.every(m => /^L-/i.test(m.code ?? ''));
    const byDay = new Map<number, BoardMatch[]>();
    const loose: BoardMatch[] = [];
    for (const m of list) {
      const md = matchdayOf(m.code, groups);
      if (md === null) loose.push(m);
      else byDay.set(md, [...(byDay.get(md) ?? []), m]);
    }
    // Codes we cannot read: chunks of a round's size in kick-off order.
    if (loose.length) {
      const size = Math.max(1, groups.reduce((s, g) => s + Math.floor(g.teams.length / 2), 0) || 4);
      let md = Math.max(0, ...byDay.keys()) + 1;
      for (let i = 0; i < loose.length; i += size) byDay.set(md++, loose.slice(i, i + size));
    }
    // Rounds, never "matchdays": the owner's whole tournament is one evening (match days are
    // the windows in the schedule, src/lib/tournament/format/schedule.ts).
    const word = 'Round';
    const beats: FixtureBeat[] = [...byDay.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([md, ms]) => {
        const cards = ms.map(m => cardOf(m, groupLabel(m.code, league)));
        return { key: `md${md}`, title: `${word} ${md}`, sub: span(cards), cards };
      });
    const cards = beats.flatMap(b => b.cards);
    const n = cards.length;
    return {
      kind,
      beats,
      cards,
      rounds: [],
      thirdId: null,
      summary: `${n} match${n === 1 ? '' : 'es'} · ${beats.length} ${word.toLowerCase()}${beats.length === 1 ? '' : 's'}`,
      from,
    };
  }
  const br = bracketOf(list, format, null);
  const beats: FixtureBeat[] = [];
  const rounds: FixturesModel['rounds'] = [];
  for (const r of br.rounds) {
    const real = r.matches.filter(m => !m.id.startsWith('ph-'));
    rounds.push({ key: r.key, label: r.label, ids: real.map(m => m.id) });
    // The losers' final plays before the final: its own beat just before it.
    if (r.key === 'F' && br.third) {
      const c = cardOf(br.third, tieName(br.third.code ?? '3P'));
      beats.push({ key: '3P', title: tieName('3P'), sub: span([c]), cards: [c] });
    }
    const cards = real.map(m => cardOf(m, tieName(m.code)));
    if (cards.length) beats.push({ key: r.key, title: r.key === 'F' ? 'The final' : r.label, sub: span(cards), cards });
  }
  // Knockout matches the bracket did not place (unusual codes): a last beat.
  const placed = new Set(beats.flatMap(b => b.cards.map(c => c.id)));
  const rest = list.filter(m => !placed.has(m.id));
  if (rest.length) beats.push({ key: 'more', title: 'Knockout', sub: '', cards: rest.map(m => cardOf(m, tieName(m.code))) });
  const cards = beats.flatMap(b => b.cards);
  return {
    kind,
    beats,
    cards,
    rounds,
    thirdId: br.third && placed.has(br.third.id) ? br.third.id : null,
    summary: `${cards.length} match${cards.length === 1 ? '' : 'es'} · ${rounds.map(r => r.label.toLowerCase()).join(', ')}`,
    from,
  };
}

/** The viewer's fixtures, in kick-off order. */
export function myFixtures(model: Pick<FixturesModel, 'cards'>, teamId: string | null | undefined): FixtureCard[] {
  if (!teamId) return [];
  return model.cards.filter(c => c.home === teamId || c.away === teamId);
}

/** The opponent of `teamId` in a card (null = not known yet). */
export const opponentOf = (c: FixtureCard, teamId: string): string | null => (c.home === teamId ? c.away : c.home);

/* ------------------------------------------------------------------ the timeline */

export const FX_CARD_STEPS = ['in', 'lock', 'stamp', 'fly'] as const;
export type FxCardStep = (typeof FX_CARD_STEPS)[number];

export interface FxCardTiming {
  id: string;
  beat: number;
  /** Index in reveal order. */
  index: number;
  /** The two sides come in from either edge. */
  in: number;
  /** They lock together on the VS: the hit. */
  lock: number;
  /** Kick-off time and pitch stamped under it. */
  stamp: number;
  /** The card flies into its slot on the board. */
  fly: number;
  /** It sits in its slot (the next card starts here). */
  landed: number;
}

export interface FxBeatTiming {
  key: string;
  /** The beat's title slams in (on a bar's downbeat). */
  title: number;
  cards: FxCardTiming[];
  end: number;
}

export interface FxPlan {
  reduced: boolean;
  /** The music's tempo: every time below sits on this grid (FixturesRevealScore plays to it). */
  bpm: number;
  /** One beat (ms). */
  beatMs: number;
  /** Beats in a card (3, or 2 / 1.5 for a big league); a tie of two unknown teams has 2. */
  cardBeats: number;
  /** The intro title ("Fixtures") runs from 0 to `beats[0].title`. */
  beats: FxBeatTiming[];
  /** Every card is in: the full board settles (and the captain's own first match). */
  outro: number;
  /** onDone. */
  end: number;
}

/** Reduced motion: the whole schedule at once, held, then the board. */
export const FX_REDUCED_HOLD = { group: 6500, knockout: 5000 } as const;

/** The reveal's tempo: a driving 128 BPM (one bar = 1.875 s). */
export const FX_BPM = 128;
export const FX_BEAT_MS = 60_000 / FX_BPM;

/** Beats of the intro, a round title (the final's is a two-bar hook) and the outro. */
const FX_INTRO_BEATS = 4;
const FX_TITLE_BEATS = 2;
const FX_FINAL_TITLE_BEATS = 4;
const FX_OUTRO_BEATS = 8;
/** Longest reveal before cards get shorter. */
const FX_BUDGET_MS = 40_000;

/**
 * Where a card's steps sit, in beats from its start: the lock always lands on the grid (a beat; an
 * eighth for the shortest cards), the stamp an eighth / sixteenth after it, then the whip.
 */
const CARD_STEPS: Record<number, { lock: number; stamp: number; fly: number }> = {
  3: { lock: 1, stamp: 1.5, fly: 2.25 },
  2: { lock: 1, stamp: 1.25, fly: 1.5 },
  1.5: { lock: 0.5, stamp: 0.75, fly: 1 },
};

/** Card length and round snap (beats), longest first: the first that fits the budget is used. */
const FX_FITS: { card: number; snap: number }[] = [
  { card: 3, snap: 4 },
  { card: 2, snap: 4 },
  { card: 2, snap: 2 },
  { card: 1.5, snap: 2 },
];

/**
 * The timeline (ms), tempo-locked to FX_BPM so the score and the screen share one grid: every
 * section is whole bars, so each round title slams on a downbeat and each fixture locks on a beat.
 * Group, owner's format (12 fixtures, 3 rounds): intro 1 bar, each round 4 bars (title 2 beats,
 * 4 fixtures of 3 beats, 2 beats of build), outro 2 bars: 30 bars = 28.1 s. Knockout (SF1, SF2,
 * 3P, F): intro 1 bar, semis 2 bars, losers' final 1 bar, the final 2 bars (a 4-beat title), outro
 * 2 bars: 15 s. A big league shortens the cards (2, then 1.5 beats) and snaps rounds to half bars.
 */
export function fixturesPlan(model: Pick<FixturesModel, 'kind' | 'beats'>, reduced: boolean): FxPlan {
  const ko = model.kind === 'knockout';
  const beatMs = FX_BEAT_MS;
  if (reduced) {
    let index = 0;
    const beats = model.beats.map((b, bi) => ({
      key: b.key,
      title: 0,
      end: 0,
      cards: b.cards.map(c => ({ id: c.id, beat: bi, index: index++, in: 0, lock: 0, stamp: 0, fly: 0, landed: 0 })),
    }));
    return { reduced, bpm: FX_BPM, beatMs, cardBeats: 0, beats, outro: 0, end: FX_REDUCED_HOLD[model.kind] };
  }
  // A tie of two unknown teams (losers' final, final) is quicker: no crests to lock.
  const blindOf = (c: Pick<FixtureCard, 'home' | 'away'>) => ko && !c.home && !c.away;
  const layout = (fit: { card: number; snap: number }) => {
    let beat = FX_INTRO_BEATS;
    const rounds = model.beats.map(b => {
      const title = beat;
      beat += ko && b.key === 'F' ? FX_FINAL_TITLE_BEATS : FX_TITLE_BEATS;
      const cards = b.cards.map(c => {
        const len = blindOf(c) ? Math.min(2, fit.card) : fit.card;
        const s = beat;
        beat += len;
        return { c, s, len };
      });
      beat = title + Math.ceil((beat - title) / fit.snap - 1e-9) * fit.snap;
      return { b, title, cards, end: beat };
    });
    return { rounds, outro: beat, end: beat + FX_OUTRO_BEATS };
  };
  const fit = FX_FITS.find(f => layout(f).end * beatMs <= FX_BUDGET_MS) ?? FX_FITS[FX_FITS.length - 1];
  const lay = layout(fit);
  let index = 0;
  const beats: FxBeatTiming[] = lay.rounds.map((r, bi) => ({
    key: r.b.key,
    title: r.title * beatMs,
    end: r.end * beatMs,
    cards: r.cards.map(({ c, s, len }) => {
      const st = CARD_STEPS[len] ?? CARD_STEPS[2];
      return {
        id: c.id,
        beat: bi,
        index: index++,
        in: s * beatMs,
        lock: (s + st.lock) * beatMs,
        stamp: (s + st.stamp) * beatMs,
        fly: (s + st.fly) * beatMs,
        landed: (s + len) * beatMs,
      };
    }),
  }));
  return { reduced, bpm: FX_BPM, beatMs, cardBeats: fit.card, beats, outro: lay.outro * beatMs, end: lay.end * beatMs };
}

export type FxPhase = 'intro' | 'title' | 'card' | 'hold' | 'outro' | 'done';

export interface FxState {
  phase: FxPhase;
  /** Current beat (-1 in the intro; the last beat in the outro). */
  beat: number;
  /** The card on the hero stage and its step. */
  card: FxCardTiming | null;
  step: FxCardStep | null;
  /** Cards in their slots (reveal order: the first `landed`). */
  landed: number;
}

/** Where the reveal is `t` ms after its start. */
export function fxStateAt(plan: FxPlan, t: number): FxState {
  const all = plan.beats.flatMap(b => b.cards);
  if (t >= plan.end) return { phase: 'done', beat: plan.beats.length - 1, card: null, step: null, landed: all.length };
  if (plan.reduced || t >= plan.outro) return { phase: 'outro', beat: plan.beats.length - 1, card: null, step: null, landed: all.length };
  const landed = all.filter(c => t >= c.landed).length;
  const first = plan.beats[0];
  if (!first || t < first.title) return { phase: 'intro', beat: -1, card: null, step: null, landed };
  let beat = 0;
  plan.beats.forEach((b, i) => {
    if (t >= b.title) beat = i;
  });
  const b = plan.beats[beat];
  const card = b.cards.find(c => t >= c.in && t < c.landed) ?? null;
  if (card) {
    let step: FxCardStep = 'in';
    for (const s of FX_CARD_STEPS) if (t >= card[s]) step = s;
    return { phase: 'card', beat, card, step, landed };
  }
  if (!b.cards.length || t < b.cards[0].in) return { phase: 'title', beat, card: null, step: null, landed };
  return { phase: 'hold', beat, card: null, step: null, landed };
}

/** Every moment the screen changes (sorted, unique, end included). */
export function fxEventTimes(plan: FxPlan): number[] {
  const out = new Set<number>([0, plan.outro, plan.end]);
  for (const b of plan.beats) {
    out.add(b.title);
    out.add(b.end);
    for (const c of b.cards) for (const k of ['in', 'lock', 'stamp', 'fly', 'landed'] as const) out.add(Math.round(c[k]));
  }
  return [...out].map(Math.round).sort((a, b) => a - b);
}

/** The next change after `t` (null when the reveal is over). */
export function fxNextEvent(plan: FxPlan, t: number): number | null {
  for (const e of fxEventTimes(plan)) if (e > t) return e;
  return null;
}
