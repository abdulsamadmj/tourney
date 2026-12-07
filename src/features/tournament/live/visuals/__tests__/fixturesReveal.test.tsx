/**
 * The fixtures reveal (docs/design/MATCHDAY.md "fixture lotting"): when every screen starts it (the
 * cue from the live flow), what it shows (matchdays from the engine's codes, the knockout rounds),
 * its timeline (a screen opened mid-way lands on the same beat) and the shared design's markup.
 */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { OWNER_FORMAT } from '@/lib/tournament/format/contract';
import { compactMatches, generateGroupFixtures } from '@/lib/tournament/format';
import { mockGroupMatches, mockGroups, mockKnockoutMatches, mockLive, mockTeamsById } from '../../mock';
import {
  FIXTURES_CUE_MAX_AGE_MS,
  fixturesCue,
  fixturesModel,
  fixturesPlan,
  fxEventTimes,
  fxNextEvent,
  fxStateAt,
  matchdayOf,
  myFixtures,
} from '../FixturesRevealModel';
import { FixturesReveal } from '../FixturesReveal';
import { TournamentStage } from '../TournamentStage';

vi.mock('@/theme/ThemeProvider', () => ({ useTheme: () => ({ themeId: 'deadline-day', experience: { meta: { id: 'deadline-day' } } }) }));

const NOW = Date.parse('2026-12-12T09:00:00Z');
const iso = (ms: number) => new Date(ms).toISOString();
const groups = mockGroups();

describe('fixturesCue: one start for every screen, from data that already exists', () => {
  const matches = mockGroupMatches(0, false, NOW);
  const flow = (over: Record<string, unknown> = {}) => ({ stage: 'group_stage' as const, updated_at: iso(NOW), draw_state: null, ...over });

  it('group stage: starts when the flow changed (draw_end), while no group match has started', () => {
    expect(fixturesCue(flow(), matches)).toEqual({ kind: 'group', startedAt: NOW, key: `group@${NOW}`, replay: false });
    expect(fixturesCue(flow({ stage: 'league' }), matches)?.kind).toBe('group');
    expect(fixturesCue(flow(), mockGroupMatches(0, true, NOW))).toBeNull(); // first match live
    expect(fixturesCue(flow(), mockGroupMatches(3, false, NOW))).toBeNull();
    expect(fixturesCue(flow(), [])).toBeNull();
    expect(fixturesCue(null, matches)).toBeNull();
    for (const stage of ['setup', 'group_draw', 'knockout_draw', 'completed'] as const) expect(fixturesCue(flow({ stage }), matches)).toBeNull();
  });

  it('knockout: the knockout matches, not the group ones', () => {
    const all = [...mockGroupMatches(12, false, NOW), ...mockKnockoutMatches('scheduled', NOW)];
    expect(fixturesCue(flow({ stage: 'knockout' }), all)).toMatchObject({ kind: 'knockout', startedAt: NOW });
    expect(fixturesCue(flow({ stage: 'knockout' }), [...mockGroupMatches(12, false, NOW), ...mockKnockoutMatches('semis', NOW)])).toBeNull();
  });

  it("the admin's replay (draw_state.fixtures_replay_at) is a new showing and plays even after kick-off", () => {
    const at = NOW + 60 * 60_000;
    const cue = fixturesCue(flow({ updated_at: iso(at), draw_state: { fixtures_replay_at: iso(at) } }), mockGroupMatches(3, false, NOW));
    expect(cue).toEqual({ kind: 'group', startedAt: at, key: `group@${at}`, replay: true });
    // An older replay than the flow's last change does not count.
    expect(fixturesCue(flow({ updated_at: iso(at), draw_state: { fixtures_replay_at: iso(NOW) } }), matches)).toMatchObject({ startedAt: at, replay: false });
  });

  it('a stale cue is not mounted (max age)', () => {
    expect(FIXTURES_CUE_MAX_AGE_MS).toBeGreaterThan(fixturesPlan(fixturesModel('group', matches, groups, OWNER_FORMAT), false).end);
  });
});

describe('fixturesModel', () => {
  it('rounds from the engine codes (G-A-k: floor(n/2) matches a round; L-k over the whole table)', () => {
    expect(matchdayOf('G-A-1', groups)).toBe(1);
    expect(matchdayOf('G-A-2', groups)).toBe(1);
    expect(matchdayOf('G-B-3', groups)).toBe(2);
    expect(matchdayOf('G-B-6', groups)).toBe(3);
    expect(matchdayOf('SF1', groups)).toBeNull();
    const league = [{ id: 'l', name: 'League', teams: Array.from({ length: 6 }, (_, i) => ({ team_id: `t${i}`, position: i + 1 })) }];
    expect(matchdayOf('L-3', league)).toBe(1);
    expect(matchdayOf('L-4', league)).toBe(2);
  });

  it("the owner's group stage straight from the engine: 3 rounds of 4 in kick-off order", () => {
    const engineGroups = groups.map(g => ({ id: g.id, name: `Group ${g.name}`, teams: g.teams }));
    const planned = generateGroupFixtures(engineGroups, OWNER_FORMAT, new Date('2026-12-20T09:00:00Z'));
    const rows = planned.map((m, i) => ({ ...m, id: `m${i}`, status: 'scheduled', home_score: 0, away_score: 0, match_number: m.match_number }));
    const model = fixturesModel('group', compactMatches(rows), engineGroups, OWNER_FORMAT);
    expect(model.beats.map(b => [b.title, b.cards.length])).toEqual([
      ['Round 1', 4],
      ['Round 2', 4],
      ['Round 3', 4],
    ]);
    const at = model.cards.map(c => Date.parse(c.at!));
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(model.cards[0].label).toMatch(/^Group [AB]$/);
    expect(model.summary).toBe('12 matches · 3 rounds');
  });

  it('knockout: semi-finals, then the losers’ final, then the final (its own beat), with the bracket rounds', () => {
    const model = fixturesModel('knockout', [...mockGroupMatches(12, false, NOW), ...mockKnockoutMatches('scheduled', NOW)], groups, OWNER_FORMAT);
    expect(model.beats.map(b => [b.key, b.title, b.cards.map(c => c.code)])).toEqual([
      ['SF', 'Semi-finals', ['SF1', 'SF2']],
      ['3P', "Losers' final", ['3P']],
      ['F', 'The final', ['F']],
    ]);
    expect(model.rounds.map(r => [r.key, r.ids])).toEqual([
      ['SF', ['m-sf1', 'm-sf2']],
      ['F', ['m-f']],
    ]);
    expect(model.thirdId).toBe('m-3p');
    expect(model.cards.find(c => c.code === 'F')?.final).toBe(true);
  });

  it("the viewer's fixtures, first match first", () => {
    const model = fixturesModel('group', mockGroupMatches(0, false, NOW), groups, OWNER_FORMAT);
    const mine = myFixtures(model, 'tm-koc');
    expect(mine).toHaveLength(3);
    expect(mine.every(c => c.home === 'tm-koc' || c.away === 'tm-koc')).toBe(true);
    expect(myFixtures(model, null)).toEqual([]);
  });
});

describe('fixturesPlan / fxStateAt', () => {
  const group = fixturesModel('group', mockGroupMatches(0, false, NOW), groups, OWNER_FORMAT);
  const ko = fixturesModel('knockout', mockKnockoutMatches('scheduled', NOW), groups, OWNER_FORMAT);

  it('~27 s for the 12 group fixtures, ~15 s for the knockout; reduced motion holds the whole schedule', () => {
    const g = fixturesPlan(group, false);
    expect(g.end).toBeGreaterThan(25_000);
    expect(g.end).toBeLessThan(40_000);
    const k = fixturesPlan(ko, false);
    expect(k.end).toBeGreaterThan(10_000);
    expect(k.end).toBeLessThan(g.end);
    expect(fixturesPlan(group, true)).toMatchObject({ reduced: true, outro: 0, end: 6500 });
  });

  it('a big league shortens each card to stay near 40 s', () => {
    const many = { kind: 'group' as const, beats: Array.from({ length: 9 }, (_, b) => ({ key: `md${b}`, title: '', sub: '', cards: Array.from({ length: 5 }, (_, i) => ({ id: `${b}-${i}` }) as never) })) };
    const p = fixturesPlan(many, false);
    expect(p.end).toBeLessThan(52_000);
    const c = p.beats[0].cards[0];
    expect(c.landed - c.in).toBeGreaterThanOrEqual(649);
  });

  it('beats in order: intro, round title, each card in -> lock -> stamp -> fly, hold, outro, done', () => {
    const p = fixturesPlan(group, false);
    const c0 = p.beats[0].cards[0];
    expect(fxStateAt(p, 0)).toMatchObject({ phase: 'intro', beat: -1, landed: 0 });
    expect(fxStateAt(p, p.beats[0].title + 10)).toMatchObject({ phase: 'title', beat: 0 });
    expect(fxStateAt(p, c0.in + 1)).toMatchObject({ phase: 'card', step: 'in', landed: 0 });
    expect(fxStateAt(p, c0.lock + 1)).toMatchObject({ step: 'lock' });
    expect(fxStateAt(p, c0.stamp + 1)).toMatchObject({ step: 'stamp' });
    expect(fxStateAt(p, c0.fly + 1)).toMatchObject({ step: 'fly' });
    expect(fxStateAt(p, c0.landed + 1)).toMatchObject({ phase: 'card', landed: 1 });
    const last = p.beats[0].cards[3];
    expect(fxStateAt(p, last.landed + 1)).toMatchObject({ phase: 'hold', beat: 0, landed: 4 });
    expect(fxStateAt(p, p.beats[1].title + 1)).toMatchObject({ phase: 'title', beat: 1, landed: 4 });
    expect(fxStateAt(p, p.outro + 1)).toMatchObject({ phase: 'outro', landed: 12 });
    expect(fxStateAt(p, p.end)).toMatchObject({ phase: 'done' });
  });

  it('a screen opened mid-way lands on the same beat; the clock only wakes at beat boundaries', () => {
    const p = fixturesPlan(group, false);
    const mid = p.beats[1].cards[2];
    expect(fxStateAt(p, mid.lock + 50)).toMatchObject({ phase: 'card', beat: 1, step: 'lock', landed: 6 });
    const times = fxEventTimes(p);
    expect(times[0]).toBe(0);
    expect(times[times.length - 1]).toBe(Math.round(p.end));
    expect(fxNextEvent(p, mid.lock + 50)).toBe(Math.round(mid.stamp));
    expect(fxNextEvent(p, p.end)).toBeNull();
  });
});

describe('FixturesReveal (shared design) and TournamentStage', () => {
  const render = (el: React.ReactElement) => renderToStaticMarkup(el);
  const base = {
    variant: 'stage' as const,
    kind: 'group' as const,
    matches: mockGroupMatches(0, false, Date.now()),
    groups,
    format: OWNER_FORMAT,
    teamsById: mockTeamsById,
    reducedMotion: false,
  };

  it('mid-way: the lockup of the current fixture over the round columns, landed cards filled', () => {
    const plan = fixturesPlan(fixturesModel('group', base.matches, groups, OWNER_FORMAT), false);
    const c = plan.beats[1].cards[1];
    const html = render(<FixturesReveal {...base} startedAt={Date.now() - (c.stamp + 30)} />);
    expect(html).toContain('data-fixtures-reveal');
    expect(html).toContain('class="fx-lock"');
    expect(html).toContain('fx-stamp');
    expect((html.match(/data-fx-slot=/g) ?? []).length).toBe(12);
    expect((html.match(/data-filled=""/g) ?? []).length).toBe(5);
    expect(html).toContain('Round 2');
    expect(html).not.toMatch(/matchday/i);
    expect(html).not.toMatch(/rating|ovr/i);
  });

  it("the captain's phone: own fixtures marked, 'your first match' at the end", () => {
    const plan = fixturesPlan(fixturesModel('group', base.matches, groups, OWNER_FORMAT), false);
    const html = render(<FixturesReveal {...base} variant="phone" myTeamId="tm-koc" startedAt={Date.now() - (plan.outro + 300)} />);
    expect(html).toContain('Your first match');
    expect((html.match(/data-mine=""/g) ?? []).length).toBe(3);
  });

  it('reduced motion: the whole schedule at once; over: nothing', () => {
    const html = render(<FixturesReveal {...base} reducedMotion startedAt={Date.now()} />);
    expect(html).toContain('data-reduced');
    expect((html.match(/data-filled=""/g) ?? []).length).toBe(12);
    expect(render(<FixturesReveal {...base} startedAt={Date.now() - 60_000} />)).toBe('');
  });

  it('knockout: the bracket with the losers’ final under the final', () => {
    const html = render(<FixturesReveal {...base} kind="knockout" matches={mockKnockoutMatches('scheduled', Date.now())} startedAt={Date.now() - 30_000 + 29_000} />);
    expect(html).toContain('data-board="knockout"');
    expect(html).toContain('fx-br-third');
  });

  it('TournamentStage plays it over the groups board just after the draw, never on an old flow', () => {
    const fresh = mockLive('fixtures_reveal', 0, Date.now(), 3000);
    const html = render(<TournamentStage variant="stage" live={fresh} teamsById={fresh.teamsById} reducedMotion={false} />);
    expect(html).toContain('data-fixtures-reveal');
    expect(html).toContain('data-tournament-board');
    const old = mockLive('group_stage', 0, Date.now());
    expect(render(<TournamentStage variant="stage" live={old} teamsById={old.teamsById} reducedMotion={false} />)).not.toContain('data-fixtures-reveal');
    const ko = mockLive('knockout', 0, Date.now());
    expect(render(<TournamentStage variant="stage" live={ko} teamsById={ko.teamsById} reducedMotion={false} />)).not.toContain('data-fixtures-reveal');
  });
});
