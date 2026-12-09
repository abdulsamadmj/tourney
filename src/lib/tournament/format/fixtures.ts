/**
 * Fixtures: circle-method round robins per group, the knockout tree from a completed knockout draw,
 * and the schedule (slots x pitches, kick-off times, venues).
 *
 * Round robin (positions 1..n, a bye added for odd n): position 1 stays, the others rotate. Matchday 1
 * is 1v n, 2 v n-1, ...; the fixed team alternates home and away (MD2 starts n-1 v 1). For 4 teams:
 * MD1 1v4 2v3, MD2 3v1 4v2, MD3 1v2 3v4. Two legs: the second half mirrors the first, home and away
 * swapped. Codes: G-A-1.. per group in matchday order; a league (one group) uses L-1...
 *
 * Schedule: slots of matchMinutes + breakMinutes from the first kick-off; each slot fills up to
 * `pitches` matches in parallel (venue = pitch name, default "Turf n"). The group matches are
 * placed greedily in priority order (matchday first; within a matchday either the groups alternate
 * A, B, A, B or each group's matchday stays together) and a match is only placed when its teams have
 * rested minRestSlots slots, unless no rested match exists at all (then the most rested one goes).
 * The variants are compared and the one with the fewest back-to-back appearances, then the fewest
 * slots, is kept: on one pitch the owner's 2 x 4 plays A, B, A, B... with nobody back to back; on two
 * pitches each slot is a group's matchday.
 *
 * Knockout: round 1 = the draw's ties (byes go straight into round 2), then W:<code> feeds up to the
 * final, the semi-final losers (L:SF1, L:SF2) to the third-place match. Stages: F final, SF
 * semi_final, QF quarter_final, earlier rounds (R16, R32) also quarter_final (the matches.stage CHECK
 * of 0001 has no round_of_16; the code tells them apart). Knockout kick-offs: round 1 starts
 * 1 + minRestSlots slots after the last group slot (rest, and time for the live draw); a later match
 * starts at least 1 + minRestSlots slots after the matches that feed it; semis share a slot when
 * there are 2 pitches; the third-place match is always before the final, never in parallel with it.
 */
import type { FormatConfig, KnockoutDrawState, SlotLabel } from './contract';
import type { MatchStage } from '../../../types/database.types';
import { tieCode } from './knockoutDraw';

export interface PlannedMatch {
  code: string;
  stage: MatchStage;
  round: number;
  group_id: string | null;
  home_team_id: string | null;
  away_team_id: string | null;
  home_source: SlotLabel | null;
  away_source: SlotLabel | null;
  is_knockout: boolean;
  /** Schedule slot (0-based from the schedule base) and pitch (0-based). */
  slot: number;
  pitch: number;
  scheduled_at: string;
  venue: string;
  /** 1-based, in kick-off order (offset by the caller for knockout rounds). */
  match_number: number;
  next_code: string | null;
  next_slot: 'home' | 'away' | null;
  loser_next_code: string | null;
  loser_next_slot: 'home' | 'away' | null;
}

export interface FixtureGroup {
  id: string;
  /** Letter ("A"); "Group A" is fine. */
  name: string;
  teams: readonly { team_id: string; position: number }[];
}

/** Circle-method rounds over positions 1..n: [home, away] pairs per matchday (bye pairs left out). */
export function roundRobinRounds(n: number, legs: 1 | 2 = 1): [number, number][][] {
  if (n < 2) return [];
  const list = Array.from({ length: n % 2 ? n + 1 : n }, (_, i) => i + 1); // n+1 = bye when odd
  const size = list.length;
  const bye = n % 2 ? size : -1;
  const rounds: [number, number][][] = [];
  let arr = [...list];
  for (let r = 0; r < size - 1; r++) {
    const pairs: [number, number][] = [];
    for (let i = 0; i < size / 2; i++) {
      let home = arr[i];
      let away = arr[size - 1 - i];
      if (i === 0 && r % 2 === 1) [home, away] = [away, home];
      if (home === bye || away === bye) continue;
      pairs.push([home, away]);
    }
    rounds.push(pairs);
    arr = [arr[0], arr[size - 1], ...arr.slice(1, size - 1)];
  }
  if (legs === 2) return [...rounds, ...rounds.map(r => r.map(([h, a]) => [a, h] as [number, number]))];
  return rounds;
}

const letterOf = (name: string) => name.replace(/^group\s+/i, '').trim() || name;

interface Unscheduled {
  code: string;
  teams: string[];
  md: number;
  group: number;
  pair: number;
}

/** Slot assignment for items in priority order. */
export function scheduleGreedy(
  items: readonly { teams: readonly string[] }[],
  pitches: number,
  minRest: number,
  fillTired: boolean,
): { slot: number; pitch: number }[] {
  const out: { slot: number; pitch: number }[] = new Array(items.length);
  const last = new Map<string, number>();
  const remaining = items.map((_, i) => i);
  let slot = 0;
  const rested = (t: string) => !last.has(t) || slot - last.get(t)! > minRest;
  while (remaining.length) {
    const used = new Set<string>();
    const chosen: number[] = [];
    const take = (i: number) => {
      chosen.push(i);
      items[i].teams.forEach(t => used.add(t));
    };
    for (const i of remaining) {
      if (chosen.length >= pitches) break;
      if (items[i].teams.some(t => used.has(t))) continue;
      if (items[i].teams.every(rested)) take(i);
    }
    if (!chosen.length || fillTired) {
      // Most rested first (largest smallest gap), priority order on ties.
      const gap = (i: number) => Math.min(...items[i].teams.map(t => (last.has(t) ? slot - last.get(t)! : 1e9)));
      const rest = remaining.filter(i => !chosen.includes(i)).sort((a, b) => gap(b) - gap(a) || remaining.indexOf(a) - remaining.indexOf(b));
      for (const i of rest) {
        if (chosen.length >= pitches || (chosen.length && !fillTired)) break;
        if (items[i].teams.some(t => used.has(t))) continue;
        take(i);
      }
    }
    chosen.forEach((i, p) => {
      out[i] = { slot, pitch: p };
      items[i].teams.forEach(t => last.set(t, slot));
      remaining.splice(remaining.indexOf(i), 1);
    });
    slot++;
  }
  return out;
}

/** Appearances that break minRest (a team playing again within minRest slots). */
export function restViolations(items: readonly { teams: readonly string[] }[], placed: readonly { slot: number }[], minRest: number): number {
  const byTeam = new Map<string, number[]>();
  items.forEach((it, i) => it.teams.forEach(t => byTeam.set(t, [...(byTeam.get(t) ?? []), placed[i].slot])));
  let n = 0;
  for (const slots of byTeam.values()) {
    slots.sort((a, b) => a - b);
    for (let i = 1; i < slots.length; i++) if (slots[i] - slots[i - 1] <= minRest) n++;
  }
  return n;
}

const slotMs = (f: FormatConfig) => (f.schedule.matchMinutes + f.schedule.breakMinutes) * 60_000;
const pitchName = (f: FormatConfig, p: number) => f.schedule.pitchNames?.[p] || `Turf ${p + 1}`;

/**
 * Group (or league) fixtures, scheduled from `start`. `league`: one table, codes L-n.
 */
export function generateGroupFixtures(groups: readonly FixtureGroup[], format: FormatConfig, start: Date, opts: { league?: boolean } = {}): PlannedMatch[] {
  const league = opts.league ?? format.type === 'league';
  const items: Unscheduled[] = [];
  groups.forEach((g, gi) => {
    const byPos = new Map(g.teams.map(t => [t.position, t.team_id]));
    const positions = [...g.teams].sort((a, b) => a.position - b.position).map(t => t.position);
    const rounds = roundRobinRounds(positions.length, format.legs);
    let k = 0;
    rounds.forEach((pairs, md) =>
      pairs.forEach(([h, a], pi) => {
        k++;
        const home = byPos.get(positions[h - 1])!;
        const away = byPos.get(positions[a - 1])!;
        items.push({ code: league ? `L-${k}` : `G-${letterOf(g.name)}-${k}`, teams: [home, away], md: md + 1, group: gi, pair: pi });
      }),
    );
  });
  const pairMajor = [...items].sort((a, b) => a.md - b.md || a.pair - b.pair || a.group - b.group);
  const groupMajor = [...items].sort((a, b) => a.md - b.md || a.group - b.group || a.pair - b.pair);
  const pitches = Math.max(1, format.schedule.pitches);
  const minRest = format.schedule.minRestSlots;
  let best: { order: Unscheduled[]; placed: { slot: number; pitch: number }[]; score: [number, number] } | null = null;
  for (const order of [pairMajor, groupMajor]) {
    for (const fillTired of [false, true]) {
      const placed = scheduleGreedy(order, pitches, minRest, fillTired);
      const score: [number, number] = [restViolations(order, placed, minRest), Math.max(0, ...placed.map(p => p.slot)) + 1];
      if (!best || score[0] < best.score[0] || (score[0] === best.score[0] && score[1] < best.score[1])) best = { order, placed, score };
    }
  }
  if (!best) return [];
  const step = slotMs(format);
  const rows = best.order.map((it, i) => ({ it, at: best!.placed[i] }));
  rows.sort((a, b) => a.at.slot - b.at.slot || a.at.pitch - b.at.pitch);
  return rows.map(({ it, at }, i) => ({
    code: it.code,
    stage: 'group' as const,
    round: it.md,
    group_id: groups[it.group].id,
    home_team_id: it.teams[0],
    away_team_id: it.teams[1],
    home_source: null,
    away_source: null,
    is_knockout: false,
    slot: at.slot,
    pitch: at.pitch,
    scheduled_at: new Date(start.getTime() + at.slot * step).toISOString(),
    venue: pitchName(format, at.pitch),
    match_number: i + 1,
    next_code: null,
    next_slot: null,
    loser_next_code: null,
    loser_next_slot: null,
  }));
}

/** Group position labels ("A1") for a group's teams. */
export function positionLabel(groupName: string, position: number): string {
  return `${letterOf(groupName)}${position}`;
}

function stageOf(teams: number): MatchStage {
  if (teams <= 2) return 'final';
  if (teams === 4) return 'semi_final';
  return 'quarter_final';
}

interface Feed {
  team_id: string | null;
  source: SlotLabel | null;
  /** Code of the match whose winner fills this side (null for a known team / bye). */
  from: string | null;
}

/**
 * The knockout matches of a completed knockout draw (first round = the draw's ties), scheduled from
 * `base` (slot 0 = base) starting at `firstSlot`. match_number starts at `firstNumber`.
 */
export function generateKnockoutMatches(
  draw: KnockoutDrawState,
  format: FormatConfig,
  base: Date,
  opts: { firstSlot?: number; firstNumber?: number } = {},
): PlannedMatch[] {
  const byes = new Set(draw.byes ?? []);
  const p = draw.ties.length * 2;
  const plans: Omit<PlannedMatch, 'slot' | 'pitch' | 'scheduled_at' | 'venue' | 'match_number'>[] = [];
  // Round 1
  let feeds: Feed[] = [];
  let round = 1;
  for (const t of draw.ties) {
    if (byes.has(t.code)) {
      feeds.push({ team_id: t.home?.team_id || null, source: t.home?.slot ?? null, from: null });
      continue;
    }
    plans.push({
      code: t.code,
      stage: stageOf(p),
      round,
      group_id: null,
      // Preset bracket before the standings: placeholder sides (team_id '').
      home_team_id: t.home?.team_id || null,
      away_team_id: t.away?.team_id || null,
      home_source: t.home?.slot ?? null,
      away_source: t.away?.slot ?? null,
      is_knockout: true,
      next_code: null,
      next_slot: null,
      loser_next_code: null,
      loser_next_slot: null,
    });
    feeds.push({ team_id: null, source: `W:${t.code}`, from: t.code });
  }
  let teams = p / 2;
  const semiCodes: (string | null)[] = p === 4 ? draw.ties.map(t => (byes.has(t.code) ? null : t.code)) : [];
  while (teams >= 2) {
    round++;
    const next: Feed[] = [];
    for (let j = 0; j < teams / 2; j++) {
      const code = tieCode(teams, j);
      const [h, a] = [feeds[2 * j], feeds[2 * j + 1]];
      for (const [f, side] of [[h, 'home'], [a, 'away']] as const) {
        if (f.from) {
          const feeder = plans.find(x => x.code === f.from)!;
          feeder.next_code = code;
          feeder.next_slot = side;
        }
      }
      plans.push({
        code,
        stage: stageOf(teams),
        round,
        group_id: null,
        home_team_id: h.team_id,
        away_team_id: a.team_id,
        home_source: h.source,
        away_source: a.source,
        is_knockout: true,
        next_code: null,
        next_slot: null,
        loser_next_code: null,
        loser_next_slot: null,
      });
      next.push({ team_id: null, source: `W:${code}`, from: code });
      if (teams === 4) semiCodes[j] = code;
    }
    feeds = next;
    teams /= 2;
  }
  // Third place: the two semi-final losers (only when both semis are real matches).
  if (format.thirdPlace && semiCodes.length === 2 && semiCodes.every(Boolean)) {
    const final = plans.find(x => x.code === 'F')!;
    const [s1, s2] = semiCodes as string[];
    plans.find(x => x.code === s1)!.loser_next_code = '3P';
    plans.find(x => x.code === s1)!.loser_next_slot = 'home';
    plans.find(x => x.code === s2)!.loser_next_code = '3P';
    plans.find(x => x.code === s2)!.loser_next_slot = 'away';
    plans.splice(plans.indexOf(final), 0, {
      code: '3P',
      stage: 'third_place',
      round: final.round,
      group_id: null,
      home_team_id: null,
      away_team_id: null,
      home_source: `L:${s1}`,
      away_source: `L:${s2}`,
      is_knockout: true,
      next_code: null,
      next_slot: null,
      loser_next_code: null,
      loser_next_slot: null,
    });
  }
  // Schedule.
  const pitches = Math.max(1, format.schedule.pitches);
  const minRest = format.schedule.minRestSlots;
  const first = opts.firstSlot ?? 0;
  const slotOf = new Map<string, number>();
  const load = new Map<number, number>();
  let prev = first;
  const step = slotMs(format);
  const out: PlannedMatch[] = [];
  for (const m of plans) {
    const feeders = plans.filter(x => x.next_code === m.code || x.loser_next_code === m.code);
    let earliest = Math.max(first, prev, ...feeders.map(x => slotOf.get(x.code)! + 1 + minRest));
    if (m.code === 'F' && slotOf.has('3P')) earliest = Math.max(earliest, slotOf.get('3P')! + 1);
    let slot = earliest;
    while ((load.get(slot) ?? 0) >= pitches) slot++;
    const pitch = load.get(slot) ?? 0;
    load.set(slot, pitch + 1);
    slotOf.set(m.code, slot);
    prev = slot;
    out.push({ ...m, slot, pitch, scheduled_at: new Date(base.getTime() + slot * step).toISOString(), venue: pitchName(format, pitch), match_number: 0 });
  }
  out.sort((a, b) => a.slot - b.slot || a.pitch - b.pitch);
  out.forEach((m, i) => (m.match_number = (opts.firstNumber ?? 1) + i));
  return out;
}
