import { describe, expect, it } from 'vitest';
import {
  applyLiveAction,
  availableActions,
  baseMinute,
  clockConfig,
  clockOf,
  elapsedMs,
  eventMinute,
  periodMinutes,
  readClock,
  type LiveCtx,
  type LiveState,
} from '@/lib/matchday/clock';
import type { MatchClock } from '@/lib/matchday/contract';
import { creditedTeam, parseEventInput, scoreDelta, shootoutTally, storedTeam, toRecord } from '@/lib/matchday/events';
import { buildLiveMatch, isListedLive, liveStatus, sortLiveMatches } from '@/lib/matchday/live';

const T0 = Date.parse('2027-01-01T10:00:00.000Z');
const iso = (ms: number) => new Date(ms).toISOString();
const cfg = clockConfig({ matchMinutes: 20 }); // 10-minute halves, 3-minute extra time

const scheduled: LiveState = { status: 'scheduled', phase: null, period: null, running: false, started_at: null, elapsed_ms: 0, period_minutes: null };
const ctx = (ms: number, over: Partial<LiveCtx> = {}): LiveCtx => ({ now: iso(ms), cfg, knockout: false, hasTeams: true, ...over });

function run(s: LiveState, steps: [string, number, Partial<LiveCtx>?][]): LiveState {
  for (const [action, at, over] of steps) {
    const r = applyLiveAction(s, action as never, ctx(at, over));
    if (!r.ok) throw new Error(`${action}: ${r.error.code}`);
    s = r.state;
  }
  return s;
}

describe('clock config', () => {
  it('halves are half the format match length, extra time a third of a half', () => {
    expect(cfg).toEqual({ halfMinutes: 10, extraTimeMinutes: 3 });
    expect(clockConfig({ matchMinutes: 90 })).toEqual({ halfMinutes: 45, extraTimeMinutes: 15 });
    expect(clockConfig({ halfMinutes: 12 })).toEqual({ halfMinutes: 12, extraTimeMinutes: 4 });
    expect(clockConfig({ settingsMatchMinutes: 30 })).toEqual({ halfMinutes: 15, extraTimeMinutes: 5 });
    expect(clockConfig({})).toEqual({ halfMinutes: 10, extraTimeMinutes: 3 });
    expect(clockConfig({ matchMinutes: 0, halfMinutes: 7, extraTimeMinutes: 2 })).toEqual({ halfMinutes: 7, extraTimeMinutes: 2 });
  });

  it('period lengths and bases', () => {
    expect([1, 2, 3, 4, 5].map(p => periodMinutes(p as never, cfg))).toEqual([10, 10, 3, 3, 0]);
    expect([null, 1, 2, 3, 4, 5].map(p => baseMinute(p as never, cfg))).toEqual([0, 0, 10, 20, 23, 26]);
  });
});

describe('reading the clock', () => {
  const clock = (over: Partial<MatchClock>): MatchClock => ({ period: 1, running: true, started_at: iso(T0), elapsed_ms: 0, period_minutes: 10, base_minute: 0, ...over });

  it('football minutes: the first minute is 1, stoppage past the period length', () => {
    expect(readClock(clock({}), T0).minuteText).toBe("1'");
    expect(readClock(clock({}), T0 + 59_999).minute).toBe(1);
    expect(readClock(clock({}), T0 + 60_000).minuteText).toBe("2'");
    expect(readClock(clock({}), T0 + 9 * 60_000 + 30_000).minuteText).toBe("10'");
    const r = readClock(clock({}), T0 + 11 * 60_000 + 5_000);
    expect([r.minute, r.stoppage, r.minuteText, r.clockText]).toEqual([10, 2, "10+2'", '11:05']);
  });

  it('second half adds the base; a stopped clock keeps its elapsed time', () => {
    const second = clock({ period: 2, base_minute: 10, started_at: iso(T0), elapsed_ms: 90_000 });
    expect(readClock(second, T0 + 30_000)).toMatchObject({ minute: 13, minuteText: "13'", clockText: '12:00' });
    const stopped = clock({ running: false, started_at: null, elapsed_ms: 125_000 });
    expect(readClock(stopped, T0 + 999_999)).toMatchObject({ minute: 3, clockText: '02:05', running: false });
    expect(elapsedMs(stopped, T0)).toBe(125_000);
  });

  it('before kick-off and in the shoot-out', () => {
    expect(readClock(clock({ period: null, running: false }), T0)).toMatchObject({ minuteText: '', clockText: '00:00' });
    expect(readClock(clock({ period: 5, running: false, base_minute: 26 }), T0).minuteText).toBe('Pens');
  });

  it('event minute comes from the clock', () => {
    expect(eventMinute(clock({}), T0 + 4 * 60_000 + 10_000)).toEqual({ minute: 5, stoppage: 0, period: 1 });
    expect(eventMinute(clock({}), T0 + 10 * 60_000 + 1)).toEqual({ minute: 10, stoppage: 1, period: 1 });
  });
});

describe('live actions', () => {
  it('start -> pause -> resume banks the elapsed time exactly', () => {
    let s = run(scheduled, [['start', T0]]);
    expect(s).toMatchObject({ status: 'live', phase: 'playing', period: 1, running: true, started_at: iso(T0), elapsed_ms: 0, period_minutes: 10 });
    s = run(s, [['pause', T0 + 125_000]]);
    expect(s).toMatchObject({ running: false, started_at: null, elapsed_ms: 125_000 });
    s = run(s, [['resume', T0 + 200_000]]);
    expect(s).toMatchObject({ running: true, started_at: iso(T0 + 200_000), elapsed_ms: 125_000 });
    expect(elapsedMs(s, T0 + 260_000)).toBe(185_000);
    expect(readClock(clockOf(s, cfg), T0 + 260_000, cfg).minuteText).toBe("4'");
  });

  it('half time, second half, full time; auto events', () => {
    const start = applyLiveAction(scheduled, 'start', ctx(T0));
    expect(start.ok && start.event).toEqual({ kind: 'kickoff', period: 1, minute: 0 });
    let s = start.ok ? start.state : scheduled;
    const ht = applyLiveAction(s, 'half_time', ctx(T0 + 10 * 60_000 + 30_000));
    expect(ht.ok && ht.event).toEqual({ kind: 'half_time', period: 1, minute: 10 });
    s = ht.ok ? ht.state : s;
    expect(s).toMatchObject({ phase: 'break', running: false, period: 1 });
    expect(liveStatus({ status: s.status, live_phase: s.phase })).toBe('half_time');
    const second = applyLiveAction(s, 'second_half', ctx(T0 + 15 * 60_000));
    expect(second.ok && second.event).toEqual({ kind: 'kickoff', period: 2, minute: 10 });
    s = second.ok ? second.state : s;
    expect(s).toMatchObject({ phase: 'playing', period: 2, running: true, elapsed_ms: 0 });
    const end = applyLiveAction(s, 'end', ctx(T0 + 25 * 60_000));
    expect(end.ok && end.event).toEqual({ kind: 'full_time', period: 2, minute: 20 });
    expect(end.ok && end.state).toMatchObject({ running: false, phase: null, elapsed_ms: 10 * 60_000 });
  });

  it('refuses actions out of order', () => {
    const code = (s: LiveState, a: string, over: Partial<LiveCtx> = {}) => {
      const r = applyLiveAction(s, a as never, ctx(T0, over));
      return r.ok ? 'ok' : r.error.code;
    };
    expect(code(scheduled, 'pause')).toBe('not_live');
    expect(code(scheduled, 'start', { hasTeams: false })).toBe('teams_unknown');
    const live = run(scheduled, [['start', T0]]);
    expect(code(live, 'start')).toBe('already_live');
    expect(code(live, 'resume')).toBe('already_running');
    expect(code(live, 'second_half')).toBe('wrong_period');
    expect(code(live, 'extra_time')).toBe('not_knockout');
    const brk = run(live, [['half_time', T0 + 1000]]);
    expect(code(brk, 'pause')).toBe('in_break');
    expect(code(brk, 'resume')).toBe('in_break');
    expect(code(brk, 'half_time')).toBe('wrong_period');
    expect(code({ ...live, status: 'completed' }, 'pause')).toBe('match_completed');
    expect(code(live, 'reopen')).toBe('not_completed');
    expect(code(live, 'nope')).toBe('unknown_action');
  });

  it('knockout: extra time halves, shoot-out, reopen', () => {
    const k = { knockout: true };
    let s = run(scheduled, [['start', T0, k], ['half_time', T0 + 1, k], ['second_half', T0 + 2, k]]);
    expect(availableActions(s, true)).toEqual(['pause', 'extra_time', 'shootout', 'end']);
    s = run(s, [['extra_time', T0 + 3, k]]);
    expect(s).toMatchObject({ period: 3, period_minutes: 3, running: true });
    s = run(s, [['half_time', T0 + 4, k]]);
    expect(availableActions(s, true)).toEqual(['extra_time', 'end']);
    s = run(s, [['extra_time', T0 + 5, k]]);
    expect(s).toMatchObject({ period: 4, phase: 'playing' });
    s = run(s, [['shootout', T0 + 6, k]]);
    expect(s).toMatchObject({ period: 5, running: false, started_at: null, period_minutes: null });
    expect(availableActions(s, true)).toEqual(['end']);
    s = run(s, [['end', T0 + 7, k]]);
    const done = { ...s, status: 'completed' };
    expect(availableActions(done, true)).toEqual(['reopen']);
    const re = applyLiveAction(done, 'reopen', ctx(T0 + 8, k));
    expect(re.ok && re.state).toMatchObject({ status: 'live', period: 5, running: false });
    expect(availableActions(scheduled, false)).toEqual(['start']);
  });
});

describe('events: own goals, score, shoot-out, input', () => {
  const sides = { home_team_id: 'H', away_team_id: 'A' };

  it('own goal: credited team in the API, the player team in the table', () => {
    expect(storedTeam('own_goal', 'A', sides)).toBe('H');
    expect(creditedTeam('own_goal', 'H', sides)).toBe('A');
    expect(storedTeam('goal', 'A', sides)).toBe('A');
    expect(scoreDelta('own_goal', 'A', sides)).toEqual({ home: 0, away: 1 });
    expect(scoreDelta('penalty_goal', 'H', sides)).toEqual({ home: 1, away: 0 });
    expect(scoreDelta('penalty_miss', 'H', sides)).toEqual({ home: 0, away: 0 });
    const rec = toRecord({ id: 'e', match_id: 'm', team_id: 'H', player_id: 'p', assist_player_id: null, event_type: 'own_goal', minute: 3, created_at: 'x', data: '{"a":1}' }, sides);
    expect(rec).toMatchObject({ kind: 'own_goal', team_id: 'A', player_id: 'p', data: { a: 1 }, note: null, period: null });
  });

  it('shoot-out tally from kicks', () => {
    const kick = (id: string, team: string, scored: boolean) => toRecord({ id, match_id: 'm', team_id: team, player_id: null, assist_player_id: null, event_type: 'shootout_kick', minute: 26, created_at: id, data: { scored } }, sides);
    const t = shootoutTally([kick('1', 'H', true), kick('2', 'A', false), kick('3', 'H', true), kick('4', 'A', true)], sides);
    expect([t.home, t.away, t.kicks.length]).toEqual([2, 1, 4]);
  });

  it('validates input', () => {
    const err = (b: Record<string, unknown>) => {
      const r = parseEventInput(b, sides);
      return r.ok ? 'ok' : r.error.message;
    };
    expect(err({ kind: 'nope' })).toMatch(/kind must be/);
    expect(err({ kind: 'goal' })).toMatch(/team_id is required/);
    expect(err({ kind: 'goal', team_id: 'X' })).toMatch(/not playing/);
    expect(err({ kind: 'shootout_kick', team_id: 'H' })).toMatch(/scored/);
    expect(err({ kind: 'custom' })).toMatch(/note/);
    expect(err({ kind: 'goal', team_id: 'H', minute: -1 })).toMatch(/minute/);
    expect(err({ kind: 'goal', team_id: 'H', note: 'x'.repeat(300) })).toMatch(/280/);
    expect(err({ kind: 'kickoff' })).toBe('ok');
    const ok = parseEventInput({ kind: 'substitution', team_id: 'H', player_id: 'p1', player_in_id: 'p2', assist_player_id: 'p3' }, sides);
    expect(ok.ok && ok.value).toMatchObject({ player_in_id: 'p2', assist_player_id: null });
    const legacy = parseEventInput({ event_type: 'goal', team_id: 'A', description: 'header' }, sides);
    expect(legacy.ok && legacy.value).toMatchObject({ kind: 'goal', note: 'header' });
    const kick = parseEventInput({ kind: 'shootout_kick', team_id: 'A', scored: true }, sides);
    expect(kick.ok && kick.value.data).toEqual({ scored: true });
    // PATCH keeps what the body leaves out
    const base = ok.ok ? ok.value : null;
    const patched = parseEventInput({ minute: 7 }, sides, base!);
    expect(patched.ok && patched.value).toMatchObject({ kind: 'substitution', player_in_id: 'p2', minute: 7 });
  });
});

describe('live match list', () => {
  const row = (over: Record<string, unknown>) => ({
    id: 'm1', status: 'live', home_team_id: 'H', away_team_id: 'A', home_score: 1, away_score: 0, stage: 'group', match_number: 1,
    clock_period: 2, clock_running: 1, clock_started_at: iso(T0), clock_elapsed_ms: 1000, clock_period_minutes: 10, live_phase: 'playing',
    ...over,
  });

  it('builds a LiveMatch with clock base and events', () => {
    const m = buildLiveMatch(row({}) as never, [{ id: 'e1', match_id: 'm1', team_id: 'H', player_id: null, assist_player_id: null, event_type: 'goal', minute: 12, period: 2, created_at: 'a' }], cfg);
    expect(m).toMatchObject({ match_id: 'm1', status: 'live', is_knockout: false, clock: { period: 2, running: true, base_minute: 10, period_minutes: 10, elapsed_ms: 1000 } });
    expect(m.events.map(e => e.kind)).toEqual(['goal']);
    expect(buildLiveMatch(row({ live_phase: 'break' }) as never, [], cfg).status).toBe('half_time');
  });

  it('lists live matches and ones ended in the last 10 minutes', () => {
    expect(isListedLive({ status: 'live', completed_at: null }, T0)).toBe(true);
    expect(isListedLive({ status: 'completed', completed_at: iso(T0 - 9 * 60_000), live_at: iso(T0 - 30 * 60_000) }, T0)).toBe(true);
    expect(isListedLive({ status: 'completed', completed_at: iso(T0 - 9 * 60_000) }, T0)).toBe(false);
    expect(isListedLive({ status: 'completed', completed_at: iso(T0 - 11 * 60_000), live_at: iso(T0 - 30 * 60_000) }, T0)).toBe(false);
    expect(isListedLive({ status: 'scheduled', completed_at: null }, T0)).toBe(false);
    const list = sortLiveMatches([
      buildLiveMatch(row({ id: 'done', status: 'completed', completed_at: iso(T0) }) as never, [], cfg),
      buildLiveMatch(row({ id: 'ht', live_phase: 'break' }) as never, [], cfg),
      buildLiveMatch(row({ id: 'live' }) as never, [], cfg),
    ]);
    expect(list.map(m => m.match_id)).toEqual(['live', 'ht', 'done']);
  });
});
