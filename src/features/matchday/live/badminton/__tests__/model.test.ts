/**
 * The badminton big screen's model: category / round from the code, where a winner goes next, the
 * courts (on now, next), the category champion, lucky losers, new rounds (never on the first
 * snapshot), the moments a snapshot adds (start, game, result; never replayed on a reload), the
 * clip strings and the narrator's lines.
 */
import { describe, expect, it } from 'vitest';
import type { LiveMatch, MatchEventRecord } from '@/lib/matchday/contract';
import { clipRequestOf } from '../../clip';
import { badmintonCues, badmintonRoundCues, badmintonUpNextCues, badmintonChampionCues, slamCues } from '../../cues';
import { narrationFor, RecentPicker } from '@/lib/announcer/matchNarration';
import { defaultMatchScript } from '@/lib/announcer/matchScript';
import { gamesWords, pointsWords } from '@/lib/announcer/badmintonScript';
import {
  bdKindOfEvent,
  bdMeta,
  championOf,
  courtsOf,
  detectNewRounds,
  enqueueBd,
  luckyLosersOf,
  newBdMemory,
  nextOnCourt,
  nextStepOf,
  nextStepWords,
  planBdMoments,
  roundsOf,
  spokenEntry,
  initialsOf,
  type BdBoardMatch,
} from '../model';
import { followUps } from '../BadmintonStage';
import { upNextTimes } from '../BadmintonMoment';
import { roundRevealPlan } from '../BadmintonRoundReveal';
import { idleSlides } from '../BadmintonBoard';
import { mockBdFrame, MOCK_BD_SETTINGS } from '../mock';
import { bdContextOf } from '../model';

const T0 = Date.parse('2026-12-13T10:30:00Z');

const bm = (code: string, o: Partial<BdBoardMatch> = {}): BdBoardMatch => ({
  id: code,
  code,
  stage: 'quarter_final',
  status: 'scheduled',
  home_team_id: null,
  away_team_id: null,
  home_score: 0,
  away_score: 0,
  scheduled_at: null,
  venue: null,
  winner_team_id: null,
  ...o,
});

const ev = (id: string, kind: MatchEventRecord['kind'], at: number, data: Record<string, unknown> | null = null): MatchEventRecord => ({
  id,
  match_id: 'm1',
  team_id: null,
  player_id: null,
  assist_player_id: null,
  player_in_id: null,
  kind,
  period: null,
  minute: 0,
  note: null,
  data,
  created_by: null,
  created_at: new Date(T0 + at).toISOString(),
});

const live = (status: LiveMatch['status'], events: MatchEventRecord[], o: Partial<LiveMatch> = {}): LiveMatch => ({
  match_id: 'm1',
  code: 'MS-R2-1',
  status,
  home_team_id: 'a',
  away_team_id: 'b',
  home_score: 0,
  away_score: 0,
  home_pens: null,
  away_pens: null,
  clock: { period: null, running: false, started_at: null, elapsed_ms: 0, period_minutes: 0 },
  venue: 'Court 1',
  events,
  lineups: { home: null, away: null },
  ...o,
});

describe('category and round', () => {
  it('reads the category and round from the columns, else the code', () => {
    expect(bdMeta({ code: 'MS-R2-3' })).toEqual({ category: 'MS', round: 2, position: 2 });
    expect(bdMeta({ code: 'G-A-1' })).toEqual({ category: null, round: null, position: null });
    expect(bdMeta({ code: 'X', category: 'XD', round: 1 })).toMatchObject({ category: 'XD', round: 1 });
  });

  it('labels rounds and says where a winner goes', () => {
    const ms = [bm('MS-R1-1'), bm('MS-R1-2'), bm('MS-R1-3'), bm('MS-R1-4'), bm('MS-R1-5')];
    expect(roundsOf(ms, 'MS').map(r => r.label)).toEqual(['Round 1']);
    // five matches: five winners and a lucky loser -> three matches (roundLabel: quarter-finals)
    expect(nextStepWords(nextStepOf(ms, ms[0]))).toBe('Into the Quarter-finals');
    const big = Array.from({ length: 8 }, (_, i) => bm(`MS-R1-${i + 1}`));
    expect(nextStepWords(nextStepOf(big, big[0]))).toBe('Into the Quarter-finals');
    const huge = Array.from({ length: 16 }, (_, i) => bm(`MS-R1-${i + 1}`));
    expect(nextStepWords(nextStepOf(huge, huge[0]))).toBe('Into Round 2');
    const semis = [bm('MS-R2-1'), bm('MS-R2-2')];
    expect(nextStepWords(nextStepOf(semis, semis[0]))).toBe('Into the Final');
    const qf = [bm('MS-R2-1'), bm('MS-R2-2'), bm('MS-R2-3'), bm('MS-R2-4')];
    expect(nextStepWords(nextStepOf(qf, qf[0]))).toBe('Into the Semi-finals');
    expect(nextStepWords(nextStepOf([bm('XD-R3-1')], bm('XD-R3-1')), true)).toBe('Champions');
    expect(nextStepWords(nextStepOf([bm('MS-R3-1')], bm('MS-R3-1')))).toBe('Champion');
  });
});

describe('courts and champions', () => {
  const at = (h: number) => new Date(T0 + h * 3600_000).toISOString();
  const ms = [
    bm('MS-R1-1', { status: 'completed', home_team_id: 'a', away_team_id: 'b', winner_team_id: 'a', venue: 'Court 1', home_score: 1 }),
    bm('MS-R1-2', { status: 'completed', home_team_id: 'c', away_team_id: 'd', winner_team_id: 'd', venue: 'Court 2', away_score: 1 }),
    bm('MS-R1-3', { status: 'completed', home_team_id: 'e', away_team_id: 'f', winner_team_id: 'e', venue: 'Court 1', home_score: 1 }),
    bm('MS-R2-1', { home_team_id: 'a', away_team_id: 'd', venue: 'Court 1', scheduled_at: at(2) }),
    bm('MS-R2-2', { home_team_id: 'e', away_team_id: 'b', venue: 'Court 1', scheduled_at: at(1) }),
  ];

  it('puts the live match and the next scheduled one on each court', () => {
    const c = courtsOf(['Court 1', 'Court 2'], [live('live', [], { match_id: 'x', venue: 'Court 2' })], ms);
    expect(c.map(x => [x.court, x.live?.match_id ?? null, x.next?.code ?? null])).toEqual([
      ['Court 1', null, 'MS-R2-2'],
      ['Court 2', 'x', null],
    ]);
    expect(nextOnCourt(ms, 'court 1', 'MS-R2-2')?.code).toBe('MS-R2-1');
  });

  it('finds the lucky loser coming back in', () => {
    expect([...luckyLosersOf(ms, 'MS', 2)]).toEqual(['b']);
  });

  it('crowns the winner of a played final only', () => {
    expect(championOf(ms, 'MS')).toBeNull();
    const f = bm('MS-R3-1', { status: 'completed', home_team_id: 'a', away_team_id: 'e', away_score: 1 });
    expect(championOf([...ms, f], 'MS')).toMatchObject({ champion: 'e', runnerUp: 'a' });
  });

  it('follows a result with the champions after a final, else up next on that court', () => {
    const f = bm('MS-R3-1', { status: 'completed', home_team_id: 'a', away_team_id: 'e', away_score: 1, winner_team_id: 'e' });
    expect(followUps([...ms, f], live('completed', [], { match_id: 'MS-R3-1', code: 'MS-R3-1' }))).toEqual([{ key: 'champion:MS', kind: 'champion', category: 'MS' }]);
    expect(followUps(ms, live('completed', [], { match_id: 'MS-R1-3', code: 'MS-R1-3', venue: 'Court 1' }))).toEqual([{ key: 'next:MS-R2-2', kind: 'next', matchId: 'MS-R2-2' }]);
  });

  it('reveals a round drawn while watching, never on the first snapshot', () => {
    const first = detectNewRounds(null, ms);
    expect(first.fresh).toEqual([]);
    const again = detectNewRounds(first.seen, [...ms, bm('MS-R3-1')]);
    expect(again.fresh).toEqual([{ category: 'MS', round: 3 }]);
    expect(detectNewRounds(again.seen, [...ms, bm('MS-R3-1')]).fresh).toEqual([]);
  });
});

describe('moments', () => {
  it('plays the start, a game (not the last) and the result once; the first snapshot only records', () => {
    let mem = newBdMemory();
    let r = planBdMoments(mem, [live('scheduled', [])], T0);
    expect(r.add).toEqual([]);
    mem = r.memory;
    r = planBdMoments(mem, [live('live', [ev('k', 'kickoff', 0)])], T0 + 1000);
    expect(r.add.map(x => x.kind)).toEqual(['start']);
    mem = r.memory;
    r = planBdMoments(mem, [live('live', [ev('k', 'kickoff', 0), ev('g1', 'custom', 60_000, { badminton: 'game', game: 1, home: 21, away: 15, winner: 'home', match: false })])], T0 + 61_000);
    expect(r.add.map(x => x.kind)).toEqual(['game']);
    mem = r.memory;
    const end = [ev('k', 'kickoff', 0), ev('g1', 'custom', 60_000, { badminton: 'game', game: 1, home: 21, away: 15, winner: 'home', match: false }), ev('g2', 'custom', 90_000, { badminton: 'game', game: 2, home: 21, away: 19, winner: 'home', match: true }), ev('ft', 'full_time', 90_100)];
    r = planBdMoments(mem, [live('completed', end)], T0 + 91_000);
    expect(r.add.map(x => x.kind)).toEqual(['match']);
  });

  it('never replays on a reload mid-match, and a status change alone still plays', () => {
    const r = planBdMoments(newBdMemory(), [live('live', [ev('k', 'kickoff', 0)])], T0);
    expect(r.add).toEqual([]);
    const r2 = planBdMoments(r.memory, [live('completed', [ev('k', 'kickoff', 0)])], T0 + 5000);
    expect(r2.add.map(x => x.kind)).toEqual(['match']);
  });

  it('maps events to moments', () => {
    expect(bdKindOfEvent({ kind: 'kickoff', data: null })).toBe('start');
    expect(bdKindOfEvent({ kind: 'full_time', data: null })).toBe('match');
    expect(bdKindOfEvent({ kind: 'custom', data: { badminton: 'game', match: false } })).toBe('game');
    expect(bdKindOfEvent({ kind: 'custom', data: { badminton: 'game', match: true } })).toBeNull();
    expect(bdKindOfEvent({ kind: 'custom', data: null })).toBeNull();
  });

  it('caps the queue, dropping "up next" first', () => {
    const items = Array.from({ length: 9 }, (_, i) => (i % 2 ? { key: `n${i}`, kind: 'next' as const, matchId: `m${i}` } : { key: `r${i}`, kind: 'round' as const, category: 'MS', round: i }));
    const q = enqueueBd([], items);
    expect(q.length).toBe(7);
    expect(q.filter(x => x.kind === 'round').length).toBe(5);
  });
});

describe('clip strings and cues', () => {
  it('parses the badminton clip requests', () => {
    expect(clipRequestOf('?clip=round:MS:2')).toEqual({ type: 'round', category: 'MS', round: 2 });
    expect(clipRequestOf('?clip=champion:XD')).toEqual({ type: 'champion', category: 'XD' });
    expect(clipRequestOf('?clip=round:MS:0')).toBeNull();
    expect(clipRequestOf('?clip=ev:m1:e1')).toEqual({ type: 'event', matchId: 'm1', eventId: 'e1' });
    expect(clipRequestOf('?clip=next:m1')).toEqual({ type: 'next', matchId: 'm1' });
  });

  it('builds cue sheets from the real recordings, in every theme', () => {
    for (const theme of ['deadline-day', 'matchday-press', 'hammer', 'kit-launch', 'solari', 'pit-wall', 'tinker', 'home-colours']) {
      for (const k of ['start', 'game', 'match'] as const) {
        const c = badmintonCues(k, { theme, second: 1.5 });
        expect(c.length).toBeGreaterThan(2);
        expect(c.every(x => x.src.startsWith('assets/sfx/'))).toBe(true);
        // indoors: no whistle
        expect(c.some(x => x.layer === 'whistle')).toBe(false);
      }
      expect(badmintonChampionCues(theme).length).toBeGreaterThan(4);
    }
    expect(slamCues([0.5, 0.9]).length).toBe(4);
    expect(badmintonUpNextCues('tinker', 2, [0.5, 0.9, 1.3]).filter(c => c.src.endsWith('slam.mp3')).length).toBe(3);
    expect(badmintonRoundCues('solari', [1, 2.2], 3.5).filter(c => c.src.endsWith('slam.mp3')).length).toBe(2);
  });

  it('times the up next slams and the round reveal', () => {
    expect(upNextTimes(4).slams).toEqual([0.5, 0.9, 1.3, 1.7000000000000002]);
    const p = roundRevealPlan(2, false);
    expect(p.cards[0].in).toBeGreaterThan(p.impact);
    expect(p.end).toBeGreaterThan(p.outro);
    expect(roundRevealPlan(3, true).end).toBe(4000);
  });
});

describe('narration', () => {
  const names = { teams: {}, players: {} };
  it('says points and games the badminton way', () => {
    expect(pointsWords(15, 21)).toBe('twenty-one fifteen');
    expect(gamesWords([{ home: 21, away: 18 }, { home: 15, away: 21 }, { home: 21, away: 19 }], true)).toBe('twenty-one eighteen, fifteen twenty-one, twenty-one nineteen');
    expect(spokenEntry('Anu Thomas / Meera Pillai')).toBe('Anu Thomas and Meera Pillai');
    expect(initialsOf('Anu Thomas / Meera Pillai')).toBe('AM');
    expect(initialsOf('Arjun Menon')).toBe('AM');
  });

  it('plans an English line for every badminton moment', () => {
    const picker = new RecentPicker(() => 0);
    const lines = [
      narrationFor({ kind: 'badminton', moment: 'start', key: 's', ctx: { home: 'Arjun', away: 'Kiran', court: 'court one', category: "Men's Singles", round: 'semi-finals' } }, defaultMatchScript, picker, names),
      narrationFor({ kind: 'badminton', moment: 'game', key: 'g', ctx: { winner: 'Anu and Meera', loser: 'Basil and Divya', game: 1, points: 'twenty-one seventeen', games: [1, 0] } }, defaultMatchScript, picker, names),
      narrationFor({ kind: 'badminton', moment: 'match', key: 'm', ctx: { winner: 'Arjun', loser: 'Kiran', line: 'eleven eight', into: 'the final', final: false, category: "Men's Singles" } }, defaultMatchScript, picker, names),
      narrationFor({ kind: 'badminton', moment: 'next', key: 'n', ctx: { home: 'Arjun', away: 'Jobin', court: 'court one', time: '5:15 PM', category: null } }, defaultMatchScript, picker, names),
      narrationFor({ kind: 'badminton', moment: 'round', key: 'r', ctx: { category: "Men's Singles", round: 'semi-finals', final: false, count: 2, first: { home: 'Arjun', away: 'Kiran' }, lucky: 'Rahul' } }, defaultMatchScript, picker, names),
      narrationFor({ kind: 'badminton', moment: 'champion', key: 'c', ctx: { category: 'Mixed Doubles', winner: 'Anu and Meera', doubles: true, runnerUp: null } }, defaultMatchScript, picker, names),
    ];
    for (const l of lines) {
      expect(l?.kind).toBe('major');
      expect(l?.line.text.length).toBeGreaterThan(8);
      // one "!" per part at most
      for (const p of l!.line.parts) expect((p.match(/!/g) ?? []).length).toBeLessThanOrEqual(1);
    }
    expect(lines[0]!.line.text).toContain('Arjun');
    expect(lines[2]!.line.text).toMatch(/final/i);
    expect(lines[5]!.line.text).toMatch(/Anu and Meera/);
  });
});

describe('the mock session', () => {
  it('scripts a session the board and moments can play', () => {
    const ctx = bdContextOf(MOCK_BD_SETTINGS);
    const f5 = mockBdFrame(5, T0);
    expect(f5.live.map(m => m.match_id).sort()).toEqual(['bm-MS-2-0', 'bm-XD-1-0']);
    expect(idleSlides(mockBdFrame(0, T0).matches, ctx).map(s => s.kind)).toEqual(['courts', 'bracket', 'bracket', 'upcoming', 'results']);
    const last = mockBdFrame(12, T0);
    expect(championOf(mockBdFrame(11, T0).matches, 'MS')).toBeNull();
    expect(championOf(last.matches, 'MS')?.champion).toBe('ms-1');
  });
});
