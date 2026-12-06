/**
 * Tournament dashboard model (visuals/model.ts, timing.ts) on the sample tournament (live/mock.ts):
 * new draw picks by seq (a reload never replays), the board rewound while picks wait for their
 * reveal, pick labels and forced picks, wording, the bracket, podium and matches panel.
 */
import { describe, expect, it } from 'vitest';
import { OWNER_FORMAT } from '@/lib/tournament/format/contract';
import {
  STALE_DRAW_PICK_MS,
  bracketOf,
  detectNewDrawPicks,
  drawPickKey,
  firstRoundWord,
  groupBoardOf,
  groupPickInfo,
  knockoutBoardOf,
  knockoutPickInfo,
  matchBuckets,
  matchWinner,
  podiumOf,
  rewindDraw,
  slotText,
  tableOf,
  tieName,
} from '../model';
import { DRAW_STEPS, drawPlan, drawStepAt } from '../timing';
import { mockGroupDrawState, mockGroupMatches, mockGroups, mockKnockoutDrawState, mockKnockoutMatches, mockStandings } from '../../mock';

const NOW = Date.parse('2026-12-12T09:00:00Z');

describe('detectNewDrawPicks', () => {
  it('marks the first snapshot as seen (a reload replays nothing)', () => {
    const s = mockGroupDrawState(3, NOW);
    const d = detectNewDrawPicks(null, s, NOW);
    expect(d.fresh).toEqual([]);
    expect(d.seen.size).toBe(3);
  });

  it('queues new picks in seq order, once', () => {
    const first = detectNewDrawPicks(null, mockGroupDrawState(2, NOW), NOW);
    const next = mockGroupDrawState(4, NOW);
    const d = detectNewDrawPicks(first.seen, next, NOW);
    expect(d.fresh.map(p => p.seq)).toEqual([3, 4]);
    expect(detectNewDrawPicks(d.seen, next, NOW).fresh).toEqual([]);
  });

  it('skips stale picks (a tab waking up)', () => {
    const first = detectNewDrawPicks(null, mockGroupDrawState(0, NOW), NOW);
    const old = mockGroupDrawState(1, NOW - STALE_DRAW_PICK_MS - 1000);
    expect(detectNewDrawPicks(first.seen, old, NOW).fresh).toEqual([]);
  });

  it('a pick undone and redrawn with another team is new', () => {
    const s = mockGroupDrawState(1, NOW);
    const seen = detectNewDrawPicks(null, s, NOW).seen;
    const redrawn = { ...s, picks: [{ ...s.picks[0], team_id: 'tm-blue' }] };
    expect(detectNewDrawPicks(seen, redrawn, NOW).fresh).toHaveLength(1);
    expect(drawPickKey(s, s.picks[0])).not.toBe(drawPickKey(redrawn, redrawn.picks[0]));
  });
});

describe('group draw', () => {
  it('board: groups fill by position, pot left, next group', () => {
    const m = groupBoardOf(mockGroupDrawState(3, NOW));
    expect(m.size).toBe(4);
    expect(m.groups[0].slots).toEqual(['tm-red', null, 'tm-gold', null]);
    expect(m.groups[1].slots).toEqual(['tm-koc', null, null, null]);
    expect(m.pots[0]).toHaveLength(5);
    expect(m.next?.name).toBe('B');
    expect(groupBoardOf(mockGroupDrawState(8, NOW)).next).toBeNull();
  });

  it('rewinds the picks waiting for their reveal', () => {
    const s = mockGroupDrawState(4, NOW);
    const hidden = new Set([drawPickKey(s, s.picks[2]), drawPickKey(s, s.picks[3])]);
    const r = rewindDraw(s, hidden);
    expect(r.picks).toHaveLength(2);
    expect(r.pots[0]).toEqual(expect.arrayContaining(['tm-red', 'tm-neon']));
    expect(r.next_group_index).toBe(0); // the first hidden pick went to group A
    expect(rewindDraw(s, new Set())).toBe(s);
  });

  it('labels: last ball forced, last free position', () => {
    const s = mockGroupDrawState(8, NOW);
    const first = groupPickInfo(s, s.picks[0]);
    expect(first).toMatchObject({ number: 1, total: 8, ballsBefore: 8, forced: false, forcedPosition: false, groupName: 'A', position: 3 });
    expect(groupPickInfo(s, s.picks[6])).toMatchObject({ forced: false, forcedPosition: true });
    expect(groupPickInfo(s, s.picks[7])).toMatchObject({ number: 8, ballsBefore: 1, forced: true, forcedPosition: true, groupName: 'B' });
  });
});

describe('knockout draw', () => {
  it('only the first semi-final home side is a real draw (2 groups, avoid same group)', () => {
    const s = mockKnockoutDrawState(4, NOW);
    const info = s.picks.map(p => knockoutPickInfo(s, p));
    expect(info.map(i => i.forced)).toEqual([false, true, true, true]);
    expect(info[0]).toMatchObject({ tie: 'SF1', side: 'home', ballsBefore: 2, number: 1, total: 4 });
  });

  it('board: ties fill, pots empty, next side', () => {
    const m = knockoutBoardOf(mockKnockoutDrawState(1, NOW));
    expect(m.ties[0].home?.slot).toBe('1B');
    expect(m.next).toEqual({ tie: 'SF1', side: 'away' });
    expect(m.winnersPot).toEqual(['1A']);
    const s = mockKnockoutDrawState(2, NOW);
    const r = rewindDraw(s, new Set([drawPickKey(s, s.picks[1])]));
    expect(r.ties[0].away).toBeNull();
    expect(r.runnersPot).toEqual(expect.arrayContaining(['2A', '2B']));
  });
});

describe('wording', () => {
  it('slots and ties', () => {
    expect(slotText('1A')).toBe('Winner Group A');
    expect(slotText('2B')).toBe('Runner-up Group B');
    expect(slotText('3C')).toBe('3rd Group C');
    expect(slotText('W:SF1')).toBe('Winner SF1');
    expect(slotText('L:SF2')).toBe('Loser SF2');
    expect(tieName('SF2')).toBe('Semi-final 2');
    expect(tieName('3P')).toBe("Losers' final");
    expect(tieName('F')).toBe('Final');
    expect(tieName('QF3')).toBe('Quarter-final 3');
    expect(firstRoundWord(4)).toBe('semi-finals');
  });
});

describe('bracket, podium, matches', () => {
  it('placeholders before the knockout: crossover semis, final and losers final', () => {
    const b = bracketOf([], OWNER_FORMAT, null);
    expect(b.placeholder).toBe(true);
    expect(b.rounds.map(r => r.key)).toEqual(['SF', 'F']);
    expect(b.rounds[0].matches.map(m => [m.home_source, m.away_source])).toEqual([
      ['1A', '2B'],
      ['1B', '2A'],
    ]);
    expect(b.rounds[1].matches[0]).toMatchObject({ code: 'F', home_source: 'W:SF1', away_source: 'W:SF2' });
    expect(b.third).toMatchObject({ code: '3P', home_source: 'L:SF1', away_source: 'L:SF2' });
  });

  it('from the drawn ties during the knockout draw', () => {
    const b = bracketOf([], OWNER_FORMAT, mockKnockoutDrawState(2, NOW));
    expect(b.rounds[0].matches[0]).toMatchObject({ code: 'SF1', home_source: '1B', away_source: '2A' });
  });

  it('from the matches, penalties decide a level match', () => {
    const ko = mockKnockoutMatches('done', NOW);
    const b = bracketOf([...mockGroupMatches(12, false, NOW), ...ko], OWNER_FORMAT, null);
    expect(b.placeholder).toBe(false);
    expect(b.rounds.map(r => r.matches.map(m => m.code))).toEqual([['SF1', 'SF2'], ['F']]);
    expect(b.third?.code).toBe('3P');
    const sf1 = ko[0];
    expect(matchWinner({ ...sf1, winner_team_id: null })).toBe(sf1.home_team_id);
    const p = podiumOf(ko);
    expect(p.champion).toBe(ko[3].away_team_id);
    expect(p.runnerUp).toBe(ko[3].home_team_id);
    expect(p.third).toBe(ko[2].home_team_id);
  });

  it('matches panel: live, next by kick-off, latest results first', () => {
    const b = matchBuckets(mockGroupMatches(5, true, NOW), { next: 3, recent: 2 });
    expect(b.live.map(m => m.id)).toEqual(['m-g-6']);
    expect(b.next.map(m => m.id)).toEqual(['m-g-7', 'm-g-8', 'm-g-9']);
    expect(b.recent.map(m => m.id)).toEqual(['m-g-5', 'm-g-4']);
  });

  it('tables: standings, or the draw order before a match', () => {
    const groups = mockGroups();
    expect(tableOf(groups[0], {}, 2).map(r => [r.team_id, r.qualifies])).toEqual([
      ['tm-red', true],
      ['tm-cal', true],
      ['tm-gold', false],
      ['tm-mal', false],
    ]);
    const st = mockStandings(mockGroupMatches(12, false, NOW));
    const rows = tableOf(groups[0], st, 2);
    expect(rows.map(r => r.rank)).toEqual([1, 2, 3, 4]);
    expect(rows.reduce((n, r) => n + r.played, 0)).toBe(12);
  });
});

describe('draw timeline', () => {
  it('beats in order, about 4 s; forced faster; reduced straight to the result', () => {
    const p = drawPlan(false);
    const at = DRAW_STEPS.map(s => p.at[s]);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(p.end).toBeGreaterThanOrEqual(3800);
    expect(p.end).toBeLessThanOrEqual(4600);
    expect(drawPlan(false, true).end).toBeLessThan(p.end);
    const r = drawPlan(true);
    expect(drawStepAt(r, 0)).toBe('slot');
    expect(drawStepAt(p, p.at.fly + 1)).toBe('fly');
  });
});
