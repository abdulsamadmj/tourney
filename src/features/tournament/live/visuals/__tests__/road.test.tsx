/**
 * The Road to the Final: the champion's story from the dashboard data, the synced timeline, the
 * shoot-out count-up, the switcher playing it from flow.celebrate_at (and the board otherwise), no
 * ratings and bare logos.
 */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { OWNER_FORMAT, type StageBoardProps } from '@/lib/tournament/format/contract';
import { mockLive, mockSquads } from '../../mock';
import { TournamentStage } from '../TournamentStage';
import { beatAt, roadElapsed, roadMoments, roadPlan, roadStops, roadStoryOf, tableVerdict, tieStamp, MAX_PARADE } from '../road';
import { pensShown } from '../RoadToFinal';

vi.mock('@/theme/ThemeProvider', () => ({ useTheme: () => ({ themeId: 'deadline-day', experience: { meta: { id: 'deadline-day' } } }) }));

const NOW = Date.parse('2026-12-12T09:00:00Z');
const live = () => mockLive('completed', 0, NOW);
type M = StageBoardProps['matches'][number];
const match = (over: Partial<M>): M => ({
  id: over.code ?? 'm',
  code: null,
  stage: 'group',
  status: 'completed',
  home_team_id: null,
  away_team_id: null,
  home_source: null,
  away_source: null,
  home_score: 0,
  away_score: 0,
  home_pens: null,
  away_pens: null,
  scheduled_at: null,
  venue: null,
  winner_team_id: null,
  ...over,
});

describe('roadStoryOf', () => {
  it('owner format: the draw slot, 3 group results with points, the table, the semi, the final', () => {
    const l = live();
    const s = roadStoryOf(l)!;
    expect(s.champion).toBe(l.matches.find(m => m.code === 'F')!.winner_team_id);
    expect(s.draw).toEqual({ group: 'A', position: 1 });
    expect(s.matches).toHaveLength(3);
    expect(s.matches.map(m => m.label)).toEqual(['Group A · Matchday 1', 'Group A · Matchday 2', 'Group A · Matchday 3']);
    expect(s.matches.map(m => m.points)).toEqual([3, 6, 9]);
    expect(s.table).toMatchObject({ name: 'Group A', rank: 1, advance: 2 });
    expect(s.table!.rows).toHaveLength(4);
    expect(s.ties.map(t => t.code)).toEqual(['SF2']);
    expect(s.final).toMatchObject({ gf: 2, ga: 1, result: 'W', home: false });
    expect(s.runnerUp).toBeTruthy();
    expect(s.third).toBeTruthy();
    expect(s.teams).toBe(8);
    expect(tableVerdict(s.table!, false)).toBe('Top of Group A');
    expect(tieStamp(s, 0)).toBe('Into the final');
  });

  it('no champion yet: null', () => {
    expect(roadStoryOf(mockLive('knockout', 1, NOW))).toBeNull();
  });

  it('a final won on penalties: a level score, the shoot-out for / against, a win', () => {
    const l = live();
    const matches = l.matches.map(m => (m.code === 'F' ? { ...m, home_score: 1, away_score: 1, home_pens: 3, away_pens: 4 } : m));
    const s = roadStoryOf({ ...l, matches })!;
    expect(s.final).toMatchObject({ gf: 1, ga: 1, pens: { for: 4, against: 3 }, result: 'W' });
  });

  it('knockout only: no draw beat, no group matches, the rounds in order', () => {
    const matches = [
      match({ code: 'QF1', stage: 'quarter_final', home_team_id: 'a', away_team_id: 'b', home_score: 2, winner_team_id: 'a' }),
      match({ code: 'SF1', stage: 'semi_final', home_team_id: 'c', away_team_id: 'a', home_score: 0, away_score: 0, home_pens: 2, away_pens: 4, winner_team_id: 'a' }),
      match({ code: 'F', stage: 'final', home_team_id: 'a', away_team_id: 'd', home_score: 3, away_score: 1, winner_team_id: 'a' }),
    ];
    const s = roadStoryOf({ matches, groups: [], standings: {}, format: { ...OWNER_FORMAT, type: 'knockout' } })!;
    expect(s.draw).toBeNull();
    expect(s.matches).toHaveLength(0);
    expect(s.table).toBeNull();
    expect(s.ties.map(t => t.code)).toEqual(['QF1', 'SF1']);
    expect(s.ties[1]).toMatchObject({ result: 'W', pens: { for: 4, against: 2 } });
    expect(tieStamp(s, 0)).toBe('Into the semi-finals');
    const plan = roadPlan(s, 0, false);
    expect(plan.beats.map(b => b.kind)).toEqual(['open', 'tie', 'tie', 'final', 'champions']);
  });

  it('league: the table decides; the season played match by match, no final', () => {
    const teams = ['a', 'b', 'c'];
    const groups = [{ id: 'L', name: 'League', teams: teams.map((t, i) => ({ team_id: t, position: i + 1 })) }];
    const row = (t: string, rank: number, points: number) => ({ team_id: t, played: 2, won: 0, drawn: 0, lost: 0, gf: 0, ga: 0, gd: 0, points, rank, qualifies: rank === 1 });
    const standings = { L: [row('b', 1, 6), row('a', 2, 3), row('c', 3, 0)] };
    const matches = [
      match({ code: 'L-1', home_team_id: 'a', away_team_id: 'b', away_score: 1, scheduled_at: '2026-01-01T10:00:00Z' }),
      match({ code: 'L-2', home_team_id: 'b', away_team_id: 'c', home_score: 2, scheduled_at: '2026-01-01T11:00:00Z' }),
    ];
    const s = roadStoryOf({ matches, groups, standings, format: { ...OWNER_FORMAT, type: 'league' } })!;
    expect(s).toMatchObject({ champion: 'b', runnerUp: 'a', third: 'c', league: true, draw: null, final: null });
    expect(s.matches.map(m => [m.label, m.result, m.points])).toEqual([
      ['Matchday 1', 'W', 3],
      ['Matchday 2', 'W', 6],
    ]);
    expect(tableVerdict(s.table!, true)).toBe('Top of the league');
    expect(roadPlan(s, 0, false).beats.map(b => b.kind)).toEqual(['open', 'match', 'match', 'table', 'champions']);
  });
});

describe('roadPlan', () => {
  it('owner format with a squad of 10: every beat in order, ~35-50 s, cues sorted, the parade capped', () => {
    const s = roadStoryOf(live())!;
    const plan = roadPlan(s, 10, false);
    expect(plan.beats.map(b => b.kind)).toEqual(['open', 'draw', 'match', 'match', 'match', 'table', 'tie', 'final', 'champions', 'squad']);
    expect(plan.total).toBeGreaterThan(35_000);
    expect(plan.total).toBeLessThan(52_000);
    for (let i = 1; i < plan.beats.length; i++) expect(plan.beats[i].start).toBe(plan.beats[i - 1].start + plan.beats[i - 1].dur);
    expect(plan.cues.map(c => c.at)).toEqual([...plan.cues.map(c => c.at)].sort((a, b) => a - b));
    expect(plan.cues.filter(c => c.kind === 'whistle')).toHaveLength(1);
    expect(plan.cues.filter(c => c.kind === 'champions')).toHaveLength(1);
    expect(plan.cues.filter(c => c.kind === 'card')).toHaveLength(9);
    expect(plan.cues.filter(c => c.kind === 'captain')).toHaveLength(1);
    expect(roadPlan(s, 40, false).cues.filter(c => c.kind === 'card')).toHaveLength(MAX_PARADE - 1);
    expect(roadPlan(s, 0, false).beats.some(b => b.kind === 'squad')).toBe(false);
  });

  it('reduced motion: the same beats, calmer and shorter', () => {
    const s = roadStoryOf(live())!;
    const calm = roadPlan(s, 10, true);
    expect(calm.beats.map(b => b.kind)).toEqual(roadPlan(s, 10, false).beats.map(b => b.kind));
    expect(calm.total).toBeLessThan(30_000);
  });

  it('beatAt / roadElapsed / roadMoments / stops: late joiners land on the right beat', () => {
    const s = roadStoryOf(live())!;
    const plan = roadPlan(s, 10, false);
    expect(beatAt(plan, 0)!.kind).toBe('open');
    const tie = plan.beats.find(b => b.kind === 'tie')!;
    expect(beatAt(plan, tie.start + 10)!.kind).toBe('tie');
    expect(beatAt(plan, plan.total + 5000)!.kind).toBe('squad');
    expect(roadElapsed(1000, 1400)).toBe(0); // a moment late: from the top
    expect(roadElapsed(1000, 21_000)).toBe(20_000);
    expect(roadElapsed(Number.NaN, 0)).toBe(Number.POSITIVE_INFINITY);
    const later = roadMoments(plan, tie.start);
    expect(later[0]).toBeGreaterThan(tie.start);
    expect(later[later.length - 1]).toBe(plan.total);
    expect(roadStops(s, plan).map(x => x.label)).toEqual(['Draw', 'MD1', 'MD2', 'MD3', 'Group A', 'SF2', 'Final']);
  });

  it('the shoot-out counts up alternately to the totals', () => {
    expect(pensShown({ for: 5, against: 4 }, 0)).toEqual({ mine: 0, theirs: 0 });
    expect(pensShown({ for: 5, against: 4 }, 3)).toEqual({ mine: 2, theirs: 1 });
    expect(pensShown({ for: 5, against: 4 }, 9)).toEqual({ mine: 5, theirs: 4 });
    expect(pensShown({ for: 4, against: 2 }, 6)).toEqual({ mine: 4, theirs: 2 });
    expect(pensShown({ for: 1, against: 3 }, 4)).toEqual({ mine: 1, theirs: 3 });
  });
});

describe('TournamentStage on the completed stage', () => {
  const at = (iso: string | null) => {
    const l = live();
    return { ...l, flow: { ...l.flow!, celebrate_at: iso } };
  };

  it('a fresh celebration plays the Road to the Final (cold open first, no ratings, logos bare)', () => {
    const l = at(new Date().toISOString());
    const html = renderToStaticMarkup(<TournamentStage variant="stage" live={l} teamsById={l.teamsById} reducedMotion={false} squads={mockSquads()} />);
    expect(html).toContain('data-road-to-final');
    expect(html).toContain('data-road-beat="open"');
    expect(html).toContain('data-celebrating');
    expect(html).toMatch(/teams · one champion/);
    expect(html).not.toMatch(/\brating\b|overall|\bOVR\b/i);
  });

  it('a late joiner lands mid-sequence; an old or skipped celebration shows the champions board', () => {
    const s = roadStoryOf(live())!;
    const plan = roadPlan(s, 10, false);
    const tie = plan.beats.find(b => b.kind === 'tie')!;
    const mid = at(new Date(Date.now() - tie.start - 300).toISOString());
    const midHtml = renderToStaticMarkup(<TournamentStage variant="phone" live={mid} teamsById={mid.teamsById} reducedMotion={false} squads={mockSquads()} />);
    expect(midHtml).toContain('data-road-beat="tie-1"');
    expect(midHtml).toContain('Semi-final 2');

    for (const l of [at(null), at(new Date(Date.now() - 10 * 60_000).toISOString())]) {
      const html = renderToStaticMarkup(<TournamentStage variant="stage" live={l} teamsById={l.teamsById} reducedMotion={false} />);
      expect(html).not.toContain('data-road-to-final');
      expect(html).toContain('data-tournament-board="champions"');
    }
  });
});
