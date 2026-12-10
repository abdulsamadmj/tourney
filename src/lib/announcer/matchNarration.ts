/**
 * Match-day narration: what the public live dashboard says for a NarrationMoment (src/lib/matchday/contract.ts)
 * and how loudly it claims the floor. Pure (unit tested) plus a tiny in-page emitter: the screens fire
 * moments when they play them on screen (the live match layer when an event's overlay hits, the draw
 * reveal when a ball opens), and useMatchNarration (mounted once per page) speaks them.
 *
 * Priority: big moments (goals, red cards, penalties, kick-off, half time, full time, the shoot-out,
 * tournament moments) are `major` lines: they cut anything smaller. Small ones (yellow cards, subs,
 * saves, chances, fouls, notes) are `timer` lines: said only when nothing big is speaking or due, and
 * the newest cuts an older small one. So a goal always pre-empts a foul and never waits behind it.
 */
import type { LiveMatch, LiveStatus, MatchEventRecord, NarrationMoment } from '@/lib/matchday/contract';
import { readClock } from '@/features/matchday/live/clock';
import { rosterOf, scoreAfter, scoreBefore, scorerTally, sortedEvents, speakName, stageLabel, type PlayersById } from '@/features/matchday/live/model';
import type { LineKind } from './narrator';
import {
  MATCH_SPEED,
  RecentPicker,
  matchLine,
  scoreCtx,
  scoreWords,
  spellDigits,
  type GoalCtx,
  type GoalSituation,
  type MatchLine,
  type MatchMomentId,
  type MatchScript,
  type ScoreCtx,
} from './matchScript';
import { numberWords } from './numbers';
import { splitParts } from './script';
import { badmintonVariants, type BdMomentCtx, type BdMomentId } from './badmintonScript';

/** Tournament moments beyond the contract's (stage starts). */
export type TournamentNarration =
  | NarrationMoment
  | { kind: 'stage_start'; stage: 'group_draw' | 'knockout_draw' }
  | { kind: 'knockout_start'; round: string; ties: { home_team_id: string | null; away_team_id: string | null }[] }
  | { kind: 'fixtures_list'; count: number; knockout: boolean; first: { home_team_id: string | null; away_team_id: string | null } | null }
  | BadmintonNarration;

/**
 * A badminton big-screen moment (badmintonScript.ts), with its context already in words (the
 * screen knows the entries, courts and rounds). `key`: claimed once; `delayMs`: lands on the impact.
 */
export type BadmintonNarration = { [K in BdMomentId]: { kind: 'badminton'; moment: K; ctx: BdMomentCtx[K]; key: string; delayMs?: number } }[BdMomentId];

/** The match-day moment a badminton line is delivered as (pace and voice). */
const BD_AS: Record<BdMomentId, MatchMomentId> = { start: 'kickoff', game: 'goal', match: 'fullTime', next: 'kickoff', round: 'fixturesRevealed', champion: 'champions' };

export interface NarrationNames {
  teams: Record<string, { name: string } | undefined>;
  players: PlayersById;
}

export interface PlannedLine {
  line: MatchLine;
  kind: LineKind;
  /** Claim key (one narration per moment, across remounts and hosts on the page). */
  key: string;
  /** Major lines: start after this delay (lands on the overlay's impact). */
  delayMs?: number;
}

const MAJOR_EVENT_MOMENTS = new Set<MatchMomentId>(['kickoff', 'secondHalf', 'extraTime', 'shootoutStart', 'halfTime', 'fullTime', 'goal', 'ownGoal', 'penaltyGoal', 'penaltyMiss', 'secondYellow', 'red', 'shootoutKick']);

/** A team's name, or a neutral stand-in. */
function teamName(names: NarrationNames, id: string | null | undefined, fallback: string): string {
  return (id && names.teams[id]?.name) || fallback;
}

const homeName = (n: NarrationNames, m: LiveMatch) => teamName(n, m.home_team_id, 'The home side');
const awayName = (n: NarrationNames, m: LiveMatch) => teamName(n, m.away_team_id, 'The away side');

/** A custom note as safe speech: no clip separators, bounded. */
export function cleanNote(note: string | null | undefined): string | null {
  const t = (note ?? '').replace(/\|/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t) return null;
  return t.length > 160 ? `${t.slice(0, 157).replace(/\s+\S*$/, '')}…` : t;
}

/** Shoot-out score right after `event` (the match's own pens for its latest kick). */
export function pensAfter(m: LiveMatch, event: MatchEventRecord): { home: number; away: number } {
  const kicks = sortedEvents(m).filter(e => e.kind === 'shootout_kick');
  const idx = kicks.findIndex(e => e.id === event.id);
  if (idx >= 0 && idx === kicks.length - 1 && m.home_pens != null && m.away_pens != null) return { home: m.home_pens, away: m.away_pens };
  let home = 0;
  let away = 0;
  for (const k of idx < 0 ? kicks : kicks.slice(0, idx + 1)) {
    if (!(k.data && k.data.scored === true)) continue;
    if (k.team_id === m.home_team_id) home++;
    else if (k.team_id === m.away_team_id) away++;
  }
  return { home, away };
}

function situationOf(before: { team: number; opp: number }, after: { team: number; opp: number }): GoalSituation {
  if (before.team === 0 && before.opp === 0) return 'opener';
  if (after.team === after.opp) return 'level';
  if (after.team < after.opp) return 'reply';
  return before.team === before.opp ? 'lead' : 'extend';
}

function scoreOf(n: NarrationNames, m: LiveMatch, home: number, away: number): ScoreCtx {
  return scoreCtx(homeName(n, m), awayName(n, m), home, away);
}

function fullTimeCtx(n: NarrationNames, m: LiveMatch) {
  const s = scoreOf(n, m, m.home_score, m.away_score);
  const hasPens = m.home_pens != null && m.away_pens != null && m.home_pens !== m.away_pens && s.level;
  const pensWinner = hasPens ? (m.home_pens! > m.away_pens! ? s.home : s.away) : null;
  const pensLoser = hasPens ? (m.home_pens! > m.away_pens! ? s.away : s.home) : null;
  return {
    ...s,
    winner: pensWinner ?? s.leader,
    loser: pensLoser ?? s.trailer,
    pens: hasPens ? scoreWords(m.home_pens!, m.away_pens!) : null,
  };
}

/** Moment and context of a period starting. */
function periodStart(n: NarrationNames, m: LiveMatch, period: number | null, score: { home: number; away: number }): { moment: MatchMomentId; ctx: unknown } {
  const s = scoreOf(n, m, score.home, score.away);
  if (period === 2 || period === 4) return { moment: 'secondHalf', ctx: s };
  if (period === 3) return { moment: 'extraTime', ctx: s };
  if (period === 5) return { moment: 'shootoutStart', ctx: s };
  const roster = rosterOf(m, n.players);
  const cap = (id: string | null | undefined) => (id ? speakName(n.players[id], roster) : null);
  const stage = stageLabel(m.code);
  return {
    moment: 'kickoff',
    ctx: {
      home: s.home,
      away: s.away,
      stage: stage ? spellDigits(stage) : null,
      venue: m.venue ? spellDigits(m.venue) : null,
      homeCaptain: cap(m.lineups?.home?.captain_player_id),
      awayCaptain: cap(m.lineups?.away?.captain_player_id),
      lineups: !!(m.lineups?.home?.starters.length && m.lineups?.away?.starters.length),
    },
  };
}

/** The moment and context for one match event (null: nothing to say). */
export function eventMoment(n: NarrationNames, m: LiveMatch, e: MatchEventRecord): { moment: MatchMomentId; ctx: unknown } | null {
  const roster = rosterOf(m, n.players);
  const say = (id: string | null | undefined) => (id ? speakName(n.players[id], roster) : null);
  const team = teamName(n, e.team_id, 'They');
  const oppId = e.team_id === m.home_team_id ? m.away_team_id : e.team_id === m.away_team_id ? m.home_team_id : null;
  const opponent = teamName(n, oppId, 'the opposition');
  const player = { team, opponent, player: say(e.player_id), minute: e.minute };
  switch (e.kind) {
    case 'kickoff':
      return periodStart(n, m, e.period, scoreAfter(m, e));
    case 'half_time': {
      const s = scoreAfter(m, e);
      return { moment: 'halfTime', ctx: scoreOf(n, m, s.home, s.away) };
    }
    case 'full_time':
      return { moment: 'fullTime', ctx: fullTimeCtx(n, m) };
    case 'goal':
    case 'own_goal':
    case 'penalty_goal': {
      const after = scoreAfter(m, e);
      const before = scoreBefore(m, e);
      const home = e.team_id === m.home_team_id;
      const s = scoreOf(n, m, after.home, after.away);
      const len = m.clock?.period_minutes || 0;
      const ctx: GoalCtx = {
        ...s,
        team,
        opponent,
        scorer: say(e.player_id),
        assist: e.kind === 'goal' ? say(e.assist_player_id) : null,
        tally: e.kind === 'own_goal' ? 0 : scorerTally(m, e),
        situation: situationOf(
          { team: home ? before.home : before.away, opp: home ? before.away : before.home },
          { team: home ? after.home : after.away, opp: home ? after.away : after.home },
        ),
        minute: e.minute,
        late: len > 0 && (e.period ?? 0) >= 2 && e.minute >= len * 2 - 5,
      };
      return { moment: e.kind === 'own_goal' ? 'ownGoal' : e.kind === 'penalty_goal' ? 'penaltyGoal' : 'goal', ctx };
    }
    case 'penalty_miss':
      return { moment: 'penaltyMiss', ctx: player };
    case 'yellow_card':
      return { moment: 'yellow', ctx: player };
    case 'second_yellow':
      return { moment: 'secondYellow', ctx: player };
    case 'red_card':
      return { moment: 'red', ctx: player };
    case 'substitution':
      return { moment: 'sub', ctx: { team, on: say(e.player_in_id), off: say(e.player_id) } };
    case 'save':
    case 'chance':
    case 'woodwork':
    case 'foul':
    case 'corner':
    case 'offside':
    case 'injury':
      return { moment: e.kind, ctx: player };
    case 'custom': {
      const note = cleanNote(e.note);
      return note ? { moment: 'custom', ctx: { team: e.team_id ? team : null, player: say(e.player_id), note } } : null;
    }
    case 'shootout_kick': {
      const p = pensAfter(m, e);
      return { moment: 'shootoutKick', ctx: { ...scoreOf(n, m, p.home, p.away), team, taker: say(e.player_id), scored: e.data?.scored === true } };
    }
    default:
      return null;
  }
}

/** The moment for a status change that came without its event. */
export function statusMoment(n: NarrationNames, m: LiveMatch, status: LiveStatus, from?: LiveStatus | null): { moment: MatchMomentId; ctx: unknown } | null {
  if (status === 'live') return periodStart(n, m, from === 'half_time' ? Math.max(2, m.clock?.period ?? 2) : m.clock?.period ?? 1, { home: m.home_score, away: m.away_score });
  if (status === 'half_time') return { moment: 'halfTime', ctx: scoreOf(n, m, m.home_score, m.away_score) };
  if (status === 'completed') return { moment: 'fullTime', ctx: fullTimeCtx(n, m) };
  return null;
}

/** Delay (ms) before a match line, so it lands on the overlay's impact. */
const EVENT_DELAY: Partial<Record<MatchMomentId, number>> = { goal: 350, ownGoal: 350, penaltyGoal: 250 };

/**
 * What to say for a moment (null: nothing). Uses (and advances) the picker's rotation.
 */
export function narrationFor(m: TournamentNarration, script: MatchScript, picker: RecentPicker, n: NarrationNames): PlannedLine | null {
  const build = <K extends MatchMomentId>(moment: K, ctx: unknown, key: string, kind: LineKind, delayMs?: number): PlannedLine | null => {
    const line = matchLine(script, picker, moment, ctx as never);
    return line ? { line, kind, key, ...(delayMs ? { delayMs } : {}) } : null;
  };
  switch (m.kind) {
    case 'match_event': {
      const x = eventMoment(n, m.match, m.event);
      if (!x) return null;
      return build(x.moment, x.ctx, `m:${m.event.match_id}:${m.event.id}`, MAJOR_EVENT_MOMENTS.has(x.moment) ? 'major' : 'timer', EVENT_DELAY[x.moment]);
    }
    case 'match_status': {
      const x = statusMoment(n, m.match, m.status);
      if (!x) return null;
      return build(x.moment, x.ctx, `ms:${m.match.match_id}:${m.status}:${m.match.clock?.period ?? ''}`, 'major');
    }
    case 'draw_pick': {
      const slot = spellDigits(m.slot);
      return build('drawPick', { team: teamName(n, m.team_id, 'The next team'), slot, knockout: !/^group\b/i.test(m.slot) }, `draw:${m.team_id}:${m.slot}`, 'major');
    }
    case 'fixtures_revealed':
      return build('fixturesRevealed', { count: m.count, countWords: numberWords(m.count), first: null, knockout: false }, `fixtures:${m.count}`, 'major');
    case 'fixtures_list': {
      const first = m.first ? { home: teamName(n, m.first.home_team_id, 'The home side'), away: teamName(n, m.first.away_team_id, 'the away side') } : null;
      return build('fixturesRevealed', { count: m.count, countWords: numberWords(m.count), first, knockout: m.knockout }, `fixtures:${m.count}`, 'major');
    }
    case 'champions':
      return build('champions', { team: teamName(n, m.team_id, 'Our winners') }, `champions:${m.team_id}`, 'major');
    case 'stage_start':
      return build(m.stage === 'group_draw' ? 'groupDrawStart' : 'knockoutDrawStart', {}, `stage:${m.stage}`, 'major');
    case 'badminton': {
      const raw = picker.pick(`bd:${m.moment}`, badmintonVariants(m.moment, m.ctx as never));
      const parts = raw ? splitParts(raw) : [];
      if (!parts.length) return null;
      const as = BD_AS[m.moment];
      return { line: { text: parts.join(' '), parts, moment: as, speed: MATCH_SPEED[as] ?? 1 }, kind: 'major', key: `bd:${m.key}`, ...(m.delayMs ? { delayMs: m.delayMs } : {}) };
    }
    case 'knockout_start': {
      const ties = m.ties.filter(t => t.home_team_id && t.away_team_id).map(t => ({ home: teamName(n, t.home_team_id, ''), away: teamName(n, t.away_team_id, '') }));
      return build('knockoutStart', { round: m.round, ties }, 'stage:knockout', 'major');
    }
    default:
      return null;
  }
}

/** Clock minute of a match now (for logs / tests). */
export const minuteNow = (m: LiveMatch, now = Date.now()) => readClock(m.clock, now).minute;

/* ------------------------------------------------------------------ emitter */

type Listener = (m: TournamentNarration) => void;
const listeners = new Set<Listener>();

/** Fire a moment as it plays on screen (no-op when no narrator is mounted). */
export function emitNarration(m: TournamentNarration): void {
  listeners.forEach(l => {
    try {
      l(m);
    } catch {
      /* narration never breaks the screen */
    }
  });
}

/** Listen to moments (returns the unsubscribe). */
export function onNarration(l: Listener): () => void {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

export { RecentPicker };
