/**
 * Live match model: event order, score after an event, tallies, new-event detection (a reload never
 * replays), status changes, the feed (fallback from the dashboard's matches, the finished-match
 * hold), the clock, names, and the moment queue's priority.
 */
import { describe, expect, it } from 'vitest';
import { readClock } from '../clock';
import {
  FINISHED_HOLD_MS,
  EMPTY_FEED_MEMORY,
  detectNewMatchEvents,
  detectStatusChanges,
  liveMatchFromBoard,
  mergeFeed,
  momentKindOf,
  momentPlan,
  orderLiveMatches,
  scoreAfter,
  scorerTally,
  scorersOf,
  speakName,
  stageLabel,
  STALE_EVENT_MS,
} from '../model';
import { liveMatchFeedOf, playersFromAuction } from '../useLiveMatchFeed';
import { enqueueMoments } from '../useLiveMatchLayer';
import { MOCK_LIVE_PLAYERS, MATCH_A_SCRIPT, mockMatchA, mockMatchB } from '../mock';
import type { MomentItem } from '../MatchMoment';
import type { Team } from '@/types/database.types';

const NOW = Date.parse('2026-12-12T10:00:00Z');

describe('score and tallies', () => {
  it('score after each event; the match score is the truth for the latest goal', () => {
    const m = mockMatchA(MATCH_A_SCRIPT.length, NOW);
    expect([m.home_score, m.away_score]).toEqual([3, 2]);
    const goals = m.events.filter(e => ['goal', 'own_goal', 'penalty_goal'].includes(e.kind));
    expect(goals.map(g => scoreAfter(m, g))).toEqual([
      { home: 1, away: 0 },
      { home: 1, away: 1 },
      { home: 2, away: 1 },
      { home: 3, away: 1 },
      { home: 3, away: 2 },
    ]);
    // a referee's hand correction shows on the latest goal
    expect(scoreAfter({ ...m, home_score: 4 }, goals[4])).toEqual({ home: 4, away: 2 });
  });

  it('tallies count goals and penalties, not own goals; scorers per side', () => {
    const m = mockMatchA(MATCH_A_SCRIPT.length, NOW);
    const arjun = m.events.filter(e => e.player_id === 'p-arjun' && e.kind === 'goal');
    expect(arjun.map(e => scorerTally(m, e))).toEqual([1, 2]);
    const s = scorersOf(m, MOCK_LIVE_PLAYERS);
    expect(s.home).toEqual(["Arjun Menon 8', 31'", "Shafeeq Muhammed (og) 27'"]);
    expect(s.away).toEqual(["Adil Rahman 17'", "Adil Rahman (pen) 35'"]);
  });
});

describe('detection', () => {
  it('first snapshot marks everything seen; new events come once, in order; stale ones are skipped', () => {
    const a = mockMatchA(3, NOW);
    const first = detectNewMatchEvents(null, [a], NOW);
    expect(first.fresh).toEqual([]);
    const b = mockMatchA(5, NOW + 2000);
    const next = detectNewMatchEvents(first.seen, [b], NOW + 2000);
    expect(next.fresh.map(f => f.event.kind)).toEqual(['goal', 'yellow_card']);
    expect(detectNewMatchEvents(next.seen, [b], NOW + 3000).fresh).toEqual([]);
    const late = detectNewMatchEvents(first.seen, [b], NOW + 2000 + STALE_EVENT_MS + 5000);
    expect(late.fresh).toEqual([]);
  });

  it('status changes after the first snapshot', () => {
    const s0 = detectStatusChanges(null, [mockMatchA(9, NOW)]);
    expect(s0.changes).toEqual([]);
    const s1 = detectStatusChanges(s0.next, [mockMatchA(10, NOW)]);
    expect(s1.changes.map(c => [c.from, c.to])).toEqual([['live', 'half_time']]);
    const appear = detectStatusChanges(s1.next, [mockMatchA(10, NOW), mockMatchB(NOW)]);
    expect(appear.changes.map(c => [c.from, c.to])).toEqual([[null, 'live']]);
  });

  it('moment kinds and plans', () => {
    expect(momentKindOf('second_yellow')).toBe('red');
    expect(momentKindOf('pause')).toBeNull();
    expect(momentKindOf('custom')).toBe('ticker');
    expect(momentPlan('goal', true).impact).toBe(0);
    expect(momentPlan('goal', false).end).toBeGreaterThan(momentPlan('chance', false).end);
  });
});

describe('feed', () => {
  const board = (status: string, id = 'm1') => ({
    id,
    code: 'G-A-1',
    stage: 'group',
    status,
    home_team_id: 'tm-red',
    away_team_id: 'tm-gold',
    home_source: null,
    away_source: null,
    home_score: 1,
    away_score: 0,
    home_pens: null,
    away_pens: null,
    scheduled_at: null,
    venue: 'Turf 1',
    winner_team_id: null,
  });

  it('falls back to the live matches of the dashboard when the referee snapshot is not wired', () => {
    const list = liveMatchFeedOf({ matches: [board('live'), board('scheduled', 'm2'), board('completed', 'm3')] });
    expect(list.map(m => m.match_id)).toEqual(['m1']);
    expect(list[0]).toMatchObject({ status: 'live', home_score: 1, events: [], lineups: { home: null, away: null } });
    expect(liveMatchFromBoard(board('half_time')).status).toBe('half_time');
    // wired (even empty) wins over the fallback
    expect(liveMatchFeedOf({ liveMatches: [], matches: [board('live')] })).toEqual([]);
  });

  it('holds a match that just finished, then drops it', () => {
    const live = mockMatchA(MATCH_A_SCRIPT.length - 1, NOW);
    const r1 = mergeFeed(EMPTY_FEED_MEMORY, [live], NOW);
    expect(r1.matches).toHaveLength(1);
    const done = mockMatchA(MATCH_A_SCRIPT.length, NOW + 1000);
    const r2 = mergeFeed(r1.memory, [done], NOW + 1000);
    expect(r2.matches.map(m => m.status)).toEqual(['completed']);
    const r3 = mergeFeed(r2.memory, [], NOW + 30_000);
    expect(r3.matches.map(m => m.match_id)).toEqual([done.match_id]);
    const r4 = mergeFeed(r3.memory, [], NOW + 1000 + FINISHED_HOLD_MS + 1);
    expect(r4.matches).toEqual([]);
    // undoing the kick-off drops it at once
    const back = mergeFeed(r1.memory, [{ ...live, status: 'scheduled' }], NOW + 500);
    expect(back.matches).toEqual([]);
  });

  it("the viewer's match first", () => {
    const a = mockMatchA(5, NOW);
    const b = mockMatchB(NOW);
    expect(orderLiveMatches([a, b], 'tm-red').map(m => m.match_id)).toEqual([b.match_id, a.match_id]);
  });

  it('players from the auction snapshot (squads win, jersey numbers)', () => {
    const p = playersFromAuction({
      teams: [{ id: 't1', members: [{ player_id: 'p1', jersey_number: 7, player: { id: 'p1', full_name: 'Arjun Menon', nickname: null, photo_url: null, player_number: 3 } }] } as unknown as Team],
      auctionPlayers: [{ player_id: 'p2', winning_team_id: 't2', player: { id: 'p2', full_name: 'Rahul Nair' } }],
    });
    expect(p.p1).toMatchObject({ name: 'Arjun Menon', jersey_number: 7, team_id: 't1' });
    expect(p.p2).toMatchObject({ name: 'Rahul Nair', team_id: 't2' });
  });
});

describe('clock and names', () => {
  it('reads minutes across halves with added time', () => {
    const clock = { period: 2 as const, running: true, started_at: new Date(NOW - 7 * 60_000 - 12_000).toISOString(), elapsed_ms: 0, period_minutes: 20 };
    const r = readClock(clock, NOW);
    expect(r.mmss).toBe('27:12');
    expect(r.label).toBe("28'");
    const over = readClock({ ...clock, started_at: new Date(NOW - 21 * 60_000 - 5000).toISOString() }, NOW);
    expect(over.label).toBe("40+2'");
    expect(over.addedMmss).toBe('+1:05');
    expect(readClock({ ...clock, period: null }, NOW).label).toBeNull();
    expect(readClock({ ...clock, running: false, started_at: null, elapsed_ms: 20 * 60_000, period: 1 }, NOW).mmss).toBe('20:00');
  });

  it('speaks nicknames or first names, the full name on a clash', () => {
    const roster = Object.values(MOCK_LIVE_PLAYERS);
    expect(speakName(MOCK_LIVE_PLAYERS['p-arjun'], roster)).toBe('Arjun');
    expect(speakName(MOCK_LIVE_PLAYERS['p-abhi'], roster)).toBe('Abhi');
    const twin = { id: 'x', name: 'Arjun Das' };
    expect(speakName(MOCK_LIVE_PLAYERS['p-arjun'], [...roster, twin])).toBe('Arjun Menon');
    expect(speakName(null)).toBeNull();
    expect(stageLabel('G-B-5')).toBe('Group B');
    expect(stageLabel('SF1')).toBe('Semi-final 1');
  });
});

describe('moment queue', () => {
  const m = mockMatchA(5, NOW);
  const item = (key: string, kind: MomentItem['kind']): MomentItem => ({ key, kind, match: m, event: null, status: null });
  it('a goal drops the small moments waiting and cuts a small one playing', () => {
    let q = enqueueMoments([], [item('a', 'chance'), item('b', 'ticker'), item('c', 'save')]);
    q = enqueueMoments(q, [item('g', 'goal')]);
    expect(q.map(x => x.key)).toEqual(['a', 'g']);
    expect(q[0].cut).toBe(true);
  });
  it('never duplicates, caps the queue (small ones go first)', () => {
    let q: MomentItem[] = [];
    for (let i = 0; i < 12; i++) q = enqueueMoments(q, [item(`k${i}`, i % 3 === 0 ? 'goal' : 'yellow')]);
    q = enqueueMoments(q, [item('k0', 'goal')]);
    expect(q.length).toBeLessThanOrEqual(7);
    expect(new Set(q.map(x => x.key)).size).toBe(q.length);
    expect(q.filter(x => x.kind === 'goal').length).toBeGreaterThanOrEqual(3);
  });
});
