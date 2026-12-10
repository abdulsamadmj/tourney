import { describe, expect, it } from 'vitest';
import { addRally, badmintonSettings, newScore, parseScore, type BadmintonScore } from '../badminton';
import { planBadmintonAction, totalRallies, type BadmintonMatchRow } from '../badmintonMatch';
import {
  championOf,
  championsOf,
  laterRoundExists,
  planDraw,
  planProgress,
  recordedChampions,
  roundOf,
  shuffled,
  slotsFor,
  withChampion,
  type CategoryMatchRow,
} from '../badmintonProgress';

const NOW = '2026-12-13T10:00:00.000Z';
const RULES11 = { best_of: 1, points_to_win: 11 };
const RULES3 = { best_of: 3, points_to_win: 11 };

const play = (s: BadmintonScore, seq: string) => [...seq].reduce((x, c) => addRally(x, c === 'h' ? 'home' : 'away').score, s);

const live = (score: BadmintonScore, extra: Partial<BadmintonMatchRow> = {}): BadmintonMatchRow => ({
  status: 'live',
  home_team_id: 'H',
  away_team_id: 'A',
  winner_team_id: null,
  score_detail: JSON.stringify(score),
  started_at: NOW,
  live_at: NOW,
  ...extra,
});

describe('planBadmintonAction', () => {
  it('starts a scheduled match with the toss and a kickoff event', () => {
    const r = planBadmintonAction({ status: 'scheduled', home_team_id: 'H', away_team_id: 'A' }, { action: 'start', first_server: 'away' }, { rules: RULES11, now: NOW });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.set).toMatchObject({ status: 'live', live_phase: 'playing', started_at: NOW, live_at: NOW, home_score: 0, away_score: 0 });
    expect(parseScore(r.plan.set.score_detail).first_server).toBe('away');
    expect(r.plan.score.rules.points_to_win).toBe(11);
    expect(r.plan.add).toEqual([{ event_type: 'kickoff', team_id: null, period: 1, minute: 0, note: null, data: null }]);
  });

  it('changes only the first server on a live match with no rally, and refuses once under way', () => {
    const fresh = planBadmintonAction(live(newScore(RULES11, 'home')), { action: 'start', first_server: 'away' }, { now: NOW });
    expect(fresh.ok && fresh.plan.add).toEqual([]);
    expect(fresh.ok && fresh.plan.score.first_server).toBe('away');
    const going = planBadmintonAction(live(play(newScore(RULES11, 'home'), 'h')), { action: 'start', first_server: 'away' }, { now: NOW });
    expect(!going.ok && going.error.code).toBe('already_started');
    const noTeams = planBadmintonAction({ status: 'scheduled', home_team_id: 'H', away_team_id: null }, { action: 'start' }, { now: NOW });
    expect(!noTeams.ok && noTeams.error.code).toBe('teams_missing');
  });

  it('scores a rally, writes a game event and finishes the match', () => {
    const s = play(newScore(RULES3, 'home'), 'h'.repeat(10));
    const g1 = planBadmintonAction(live(s), { action: 'rally', side: 'home', seq: 10 }, { now: NOW });
    expect(g1.ok).toBe(true);
    if (!g1.ok) return;
    expect(g1.plan.set).toMatchObject({ home_score: 1, away_score: 0 });
    expect(g1.plan.set.status).toBeUndefined();
    expect(g1.plan.finished).toBe(false);
    expect(g1.plan.add).toEqual([
      { event_type: 'custom', team_id: 'H', period: 1, minute: 0, note: 'Game 1', data: { badminton: 'game', game: 1, home: 11, away: 0, winner: 'home', match: false } },
    ]);

    const atMatchPoint = play(g1.plan.score, 'h'.repeat(10));
    const won = planBadmintonAction(live(atMatchPoint), { action: 'rally', side: 'home' }, { now: NOW });
    expect(won.ok).toBe(true);
    if (!won.ok) return;
    expect(won.plan.finished).toBe(true);
    expect(won.plan.set).toMatchObject({ status: 'completed', live_phase: null, winner_team_id: 'H', completed_at: NOW, home_score: 2, away_score: 0 });
    expect(won.plan.add.map(e => e.event_type)).toEqual(['custom', 'full_time']);
    expect(won.plan.add[0].data).toMatchObject({ game: 2, match: true });
    expect(won.plan.add[1]).toMatchObject({ period: 2, data: { badminton: 'result', games: '11-0, 11-0', winner: 'home' } });
  });

  it('refuses a stale tap (seq) and rallies on a match that is not live', () => {
    const s = play(newScore(RULES11, 'home'), 'ha');
    const stale = planBadmintonAction(live(s), { action: 'rally', side: 'home', seq: 1 }, { now: NOW });
    expect(!stale.ok && stale.error).toMatchObject({ status: 409, code: 'stale_score' });
    const ok = planBadmintonAction(live(s), { action: 'rally', side: 'home', seq: 2 }, { now: NOW });
    expect(ok.ok).toBe(true);
    const notLive = planBadmintonAction({ ...live(s), status: 'scheduled' }, { action: 'rally', side: 'home' }, { now: NOW });
    expect(!notLive.ok && notLive.error.code).toBe('not_live');
    const noSide = planBadmintonAction(live(s), { action: 'rally' }, { now: NOW });
    expect(!noSide.ok && noSide.error.status).toBe(400);
  });

  it('undoes a rally, and the game event when the rally had ended a game', () => {
    const s = play(newScore(RULES3, 'home'), 'h'.repeat(11));
    expect(s.games).toHaveLength(2);
    const r = planBadmintonAction(live(s), { action: 'undo', seq: 11 }, { now: NOW });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.deleteGames).toEqual([1]);
    expect(r.plan.set).toMatchObject({ home_score: 0, away_score: 0 });
    expect(r.plan.score.games).toEqual([{ home: 10, away: 0, winner: null }]);
    expect(totalRallies(r.plan.score)).toBe(10);
    const none = planBadmintonAction(live(newScore(RULES3, 'home')), { action: 'undo' }, { now: NOW });
    expect(!none.ok && none.error.code).toBe('nothing_to_undo');
  });

  it('reopens a match won on the court by taking the winning rally back, unless the next round is drawn', () => {
    const won = play(newScore(RULES11, 'home'), 'h'.repeat(11));
    const row = live(won, { status: 'completed', winner_team_id: 'H' });
    for (const action of ['undo', 'reopen'] as const) {
      const r = planBadmintonAction(row, { action }, { now: NOW });
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.plan.reopened).toBe(true);
      expect(r.plan.deleteFullTime).toBe(true);
      expect(r.plan.deleteGames).toEqual([1]);
      expect(r.plan.set).toMatchObject({ status: 'live', live_phase: 'playing', winner_team_id: null, completed_at: null, home_score: 0 });
      expect(r.plan.score.games[0]).toEqual({ home: 10, away: 0, winner: null });
    }
    const drawn = planBadmintonAction(row, { action: 'reopen' }, { now: NOW, nextRoundDrawn: true });
    expect(!drawn.ok && drawn.error.code).toBe('next_round_drawn');
    const bye = planBadmintonAction({ status: 'completed', home_team_id: 'H', away_team_id: null, winner_team_id: 'H' }, { action: 'reopen' }, { now: NOW });
    expect(!bye.ok && bye.error.code).toBe('bye');
  });

  it('retires one side (the other wins), a walkover before the start, and takes them back', () => {
    const s = play(newScore(RULES3, 'home'), 'h'.repeat(11) + 'aaa');
    const r = planBadmintonAction(live(s), { action: 'retire', side: 'home' }, { now: NOW });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.finished).toBe(true);
    expect(r.plan.set).toMatchObject({ status: 'completed', winner_team_id: 'A', home_score: 1, away_score: 0 });
    expect(r.plan.add[0]).toMatchObject({ event_type: 'full_time', note: 'retired', data: { retired: 'home', winner: 'away', walkover: false } });

    const back = planBadmintonAction(live(s, { status: 'completed', winner_team_id: 'A' }), { action: 'reopen' }, { now: NOW });
    expect(back.ok && back.plan.set).toMatchObject({ status: 'live', winner_team_id: null });
    expect(back.ok && totalRallies(back.plan.score)).toBe(14);

    const wo = planBadmintonAction({ status: 'scheduled', home_team_id: 'H', away_team_id: 'A' }, { action: 'retire', side: 'away' }, { rules: RULES11, now: NOW });
    expect(wo.ok && wo.plan.set).toMatchObject({ status: 'completed', winner_team_id: 'H' });
    expect(wo.ok && wo.plan.add[0]).toMatchObject({ note: 'walkover', data: { walkover: true, retired: 'away' } });
    const woBack = planBadmintonAction(
      { status: 'completed', home_team_id: 'H', away_team_id: 'A', winner_team_id: 'H', score_detail: wo.ok ? wo.plan.set.score_detail : null, live_at: null },
      { action: 'undo' },
      { now: NOW },
    );
    expect(woBack.ok && woBack.plan.set).toMatchObject({ status: 'scheduled', live_phase: null, winner_team_id: null });
  });
});

const settings = badmintonSettings({
  badminton: {
    courts: ['Court 1', 'Court 2'],
    categories: [
      { id: 'MS', name: "Men's Singles", kind: 'MS', doubles: false, rules: RULES11, slots: { '1': [{ at: '2026-12-13T04:00:00.000Z', court: 'Court 2' }] } },
      { id: 'WS', name: "Women's Singles", kind: 'WS', doubles: false, rules: RULES11 },
    ],
  },
});

/** A finished match of a category: `home` beat `away` 11-n (or the reverse). */
function result(code: string, home: string, away: string | null, winner: string | null, loserPoints = 5, n = 1): CategoryMatchRow {
  const [cat, r] = code.split('-');
  let s = newScore(RULES11, 'home');
  if (away && winner) {
    const w = winner === home ? 'h' : 'a';
    const l = w === 'h' ? 'a' : 'h';
    s = play(s, l.repeat(loserPoints) + w.repeat(11));
  }
  return {
    id: `m-${code}`,
    category: cat,
    round: Number(r.slice(1)),
    code,
    match_number: n,
    home_team_id: home,
    away_team_id: away,
    winner_team_id: winner,
    status: winner ? 'completed' : 'scheduled',
    score_detail: away && winner ? JSON.stringify(s) : null,
    scheduled_at: `2026-12-13T0${n}:00:00.000Z`,
  };
}

describe('planDraw', () => {
  it('pairs entries in order, gives the last of an odd count a bye, uses the planned slots then courts in turn', () => {
    const cat = settings.categories[0];
    const other = [{ ...result('WS-R1-1', 'w1', 'w2', null, 0, 4), scheduled_at: '2026-12-13T05:00:00.000Z' }];
    const r = planDraw(['a', 'b', 'c', 'd', 'e'], cat, settings, other);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.matches.map(m => [m.code, m.home_team_id, m.away_team_id, m.status, m.winner_team_id, m.match_number])).toEqual([
      ['MS-R1-1', 'a', 'b', 'scheduled', null, 5],
      ['MS-R1-2', 'c', 'd', 'scheduled', null, 6],
      ['MS-R1-3', 'e', null, 'completed', 'e', 7],
    ]);
    expect(r.matches.every(m => m.stage === 'quarter_final' && m.round === 1)).toBe(true);
    // Slot 1 planned; slot 2 falls back: the next court in turn, 15 minutes after the latest match.
    expect(r.matches.map(m => [m.venue, m.scheduled_at])).toEqual([
      ['Court 2', '2026-12-13T04:00:00.000Z'],
      ['Court 2', '2026-12-13T05:15:00.000Z'],
      [null, null],
    ]);
  });

  it('refuses a drawn category and too few entries', () => {
    const cat = settings.categories[0];
    expect(planDraw(['a', 'b'], cat, settings, [result('MS-R1-1', 'a', 'b', null)])).toMatchObject({ ok: false, code: 'already_drawn' });
    expect(planDraw(['a'], cat, settings, [])).toMatchObject({ ok: false, code: 'too_few_entries' });
  });

  it('a two-entry draw is the final', () => {
    const r = planDraw(['a', 'b'], settings.categories[1], settings, []);
    expect(r.ok && r.matches.map(m => [m.stage, m.venue, m.scheduled_at])).toEqual([['final', 'Court 1', null]]);
  });
});

describe('planProgress', () => {
  it('waits for the round, then draws the next with the lucky loser', () => {
    const round1 = [
      result('MS-R1-1', 'a', 'b', 'a', 9, 1),
      result('MS-R1-2', 'c', 'd', 'd', 2, 2),
      result('MS-R1-3', 'e', null, null, 0, 3), // bye, never marked
    ];
    const waiting = [...round1.slice(0, 1), { ...round1[1], status: 'live', winner_team_id: null }, round1[2]];
    expect(planProgress(waiting, settings, 'MS')).toEqual({ kind: 'none' });
    const p = planProgress(round1, settings, 'MS');
    expect(p.kind).toBe('next');
    if (p.kind !== 'next') return;
    expect(p.round).toBe(2);
    expect(p.lucky).toEqual(['b']);
    expect(p.matches.map(m => [m.code, m.home_team_id, m.away_team_id, m.stage, m.match_number, m.round])).toEqual([
      ['MS-R2-1', 'a', 'd', 'semi_final', 4, 2],
      ['MS-R2-2', 'e', 'b', 'semi_final', 5, 2],
    ]);
    // No slots for round 2: courts in turn, 15 minutes after the latest match.
    expect(p.matches.map(m => [m.venue, m.scheduled_at])).toEqual([
      ['Court 1', '2026-12-13T03:15:00.000Z'],
      ['Court 2', '2026-12-13T03:15:00.000Z'],
    ]);
  });

  it('names the champion after the final, and completes when every category has one', () => {
    const ms = [result('MS-R1-1', 'a', 'b', 'a'), result('MS-R2-1', 'a', 'c', 'c', 3, 2), result('MS-R1-2', 'c', null, 'c', 0, 3)];
    expect(planProgress(ms, settings, 'MS')).toEqual({ kind: 'champion', round: 2, team_id: 'c' });
    expect(championOf(ms, 'MS')).toBe('c');
    expect(championsOf(ms, settings)).toEqual({ champions: { MS: 'c', WS: null }, complete: false });
    const all = [...ms, result('WS-R1-1', 'x', 'y', 'y', 4, 4)];
    expect(championsOf(all, settings)).toEqual({ champions: { MS: 'c', WS: 'y' }, complete: true });
  });

  it('knows rounds from the code, and when a later round exists', () => {
    expect(roundOf({ round: null, code: 'XD-R3-2' })).toBe(3);
    expect(roundOf({ round: 2, code: null })).toBe(2);
    const rows = [result('MS-R1-1', 'a', 'b', 'a'), result('MS-R2-1', 'a', 'c', null)];
    expect(laterRoundExists(rows, 'MS', 1)).toBe(true);
    expect(laterRoundExists(rows, 'MS', 2)).toBe(false);
    expect(laterRoundExists(rows, 'WS', 1)).toBe(false);
  });
});

describe('helpers', () => {
  it('records and removes a champion without touching the other settings', () => {
    const extra = { theme: 'solari', badminton: { courts: ['C1'], categories: [] } };
    const set = withChampion(JSON.stringify(extra), 'MS', 't1');
    expect(set).toEqual({ theme: 'solari', badminton: { courts: ['C1'], categories: [], champions: { MS: 't1' } } });
    expect(recordedChampions(set)).toEqual({ MS: 't1' });
    expect(recordedChampions(withChampion(set, 'MS', null))).toEqual({});
    expect(extra.badminton).not.toHaveProperty('champions');
  });

  it('shuffles with the given source and keeps every entry', () => {
    const out = shuffled(['a', 'b', 'c', 'd'], { int: () => 0 });
    expect([...out].sort()).toEqual(['a', 'b', 'c', 'd']);
    expect(out).toEqual(['b', 'c', 'd', 'a']);
  });

  it('slots with no courts set and no matches yet', () => {
    expect(slotsFor({}, [], 1, 2, [])).toEqual([
      { at: null, court: 'Court 1' },
      { at: null, court: 'Court 1' },
    ]);
  });
});
