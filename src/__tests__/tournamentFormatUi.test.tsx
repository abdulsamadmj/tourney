/**
 * Tournament format screens (docs/design/TOURNAMENT_FORMAT.md): labels, the bracket from the match
 * graph, fixture sections, draw progress, the format editor rules, penalties, and the panels.
 */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { Team } from '@/types/database.types';
import { OWNER_FORMAT, type GroupDrawState, type KnockoutDrawState, type TournamentLive } from '@/lib/tournament/format/contract';
import {
  codeTitle,
  currentStepIndex,
  errorText,
  formatSummary,
  matchCount,
  mergeFormat,
  pensLabel,
  sideName,
  sourceLabel,
  stageSteps,
  tiebreakNote,
  type FormatMatch,
} from '@/features/tournament/bracket/labels';
import { buildBracket, progression, winnerSide } from '@/features/tournament/bracket/graph';
import { fixtureSections, groupNameOf } from '@/features/tournament/bracket/fixtures';
import { outcomeLine, parsePens, isKnockoutFixture } from '@/features/tournament/bracket/results';
import { drawProgress, groupBoard, lastPickText, playedOf } from '@/features/tournament/admin/drawProgress';
import { cleanFormat, firstMatchDay, formatLocks, halvesText, moveTiebreaker, nextMatchDay, potsFrom, potsProblem, toggleTiebreaker } from '@/features/tournament/admin/formatEdit';
import { FormatSection } from '@/features/tournament/admin/FormatSection';
import { fromLocalInput, toLocalInput } from '@/features/tournament/admin/matchSchedule';
import { Bracket } from '@/features/tournament/bracket/Bracket';
import { GroupStandings, groupRows } from '@/features/tournament/bracket/GroupStandings';
import { TournamentPanel } from '@/features/tournament/admin/TournamentPanel';

vi.mock('@/theme/ThemeProvider', () => ({ useTheme: () => ({ themeId: 'deadline-day' }) }));

const team = (id: string, name: string): Team =>
  ({ id, name, tournament_id: 't', slug: id, logo_url: null, primary_color: '#d11', secondary_color: '#fff', captain_user_id: null, status: 'active' }) as Team;
const A = team('a', 'Kerala FC');
const B = team('b', 'Malabar United');
const C = team('c', 'Kochi City');
const D = team('d', 'Calicut Rovers');

let n = 0;
const match = (p: Partial<FormatMatch>): FormatMatch =>
  ({
    id: `m${++n}`,
    tournament_id: 't',
    group_id: null,
    home_team_id: null,
    away_team_id: null,
    stage: 'group',
    match_number: n,
    scheduled_at: null,
    status: 'scheduled',
    venue: 'Turf 1',
    home_score: 0,
    away_score: 0,
    winner_team_id: null,
    is_knockout: false,
    next_match_id: null,
    next_match_slot: null,
    current_minute: 0,
    started_at: null,
    completed_at: null,
    created_at: '',
    updated_at: '',
    ...p,
  }) as FormatMatch;

/** The owner's knockout: SF1, SF2 -> F (winners), 3P (losers). */
function ownerKnockout() {
  const F = match({ id: 'F', code: 'F', stage: 'final', is_knockout: true, home_source: 'W:SF1', away_source: 'W:SF2' });
  const P3 = match({ id: '3P', code: '3P', stage: 'third_place', is_knockout: true, home_source: 'L:SF1', away_source: 'L:SF2' });
  const SF1 = match({
    id: 'SF1',
    code: 'SF1',
    stage: 'semi_final',
    is_knockout: true,
    home_team_id: 'a',
    away_team_id: 'b',
    home_team: A,
    away_team: B,
    next_match_id: 'F',
    next_match_slot: 'home',
    loser_next_match_id: '3P',
    loser_next_match_slot: 'home',
  });
  const SF2 = match({
    id: 'SF2',
    code: 'SF2',
    stage: 'semi_final',
    is_knockout: true,
    home_team_id: 'c',
    away_team_id: 'd',
    home_team: C,
    away_team: D,
    next_match_id: 'F',
    next_match_slot: 'away',
    loser_next_match_id: '3P',
    loser_next_match_slot: 'away',
  });
  return { F, P3, SF1, SF2, all: [F, SF2, P3, SF1] };
}

describe('labels', () => {
  it('turns sources into plain words', () => {
    expect(sourceLabel('1A')).toBe('Winner Group A');
    expect(sourceLabel('2B')).toBe('Runner-up Group B');
    expect(sourceLabel('W:SF1')).toBe('Winner SF1');
    expect(sourceLabel('L:SF2')).toBe('Loser SF2');
    expect(sourceLabel('A3')).toBe('Group A · 3');
    expect(sourceLabel(null)).toBeNull();
  });

  it('names matches by code and shows penalties', () => {
    expect(codeTitle('SF2')).toBe('Semi-final 2');
    expect(codeTitle('3P')).toBe('Losers’ final');
    expect(codeTitle('G-A-1')).toBe('Group A · match 1');
    expect(pensLabel({ home_pens: 4, away_pens: 3 })).toBe('(4–3 pens)');
    expect(pensLabel({ home_pens: null, away_pens: null })).toBeNull();
    const { F } = ownerKnockout();
    expect(sideName(F, 'home')).toBe('Winner SF1');
  });

  it('summarises the owner format in one line', () => {
    expect(formatSummary(OWNER_FORMAT, 8)).toBe('2 groups of 4 · top 2 to the semi-finals · losers’ final · final · 16 matches');
    expect(matchCount({ ...OWNER_FORMAT, type: 'knockout' }, 8).total).toBe(8);
    expect(matchCount({ ...OWNER_FORMAT, type: 'league' }, 6).total).toBe(15);
    expect(matchCount({ ...OWNER_FORMAT, type: 'league', legs: 2 }, 4).total).toBe(12);
    expect(formatSummary({ ...OWNER_FORMAT, thirdPlace: false }, 8)).toContain('· final · 15 matches');
  });

  it('lists the stage steps per type', () => {
    expect(stageSteps('groups_knockout').map(s => s.label)).toEqual(['Auction', 'Group draw', 'Group stage', 'Knockout draw', 'Knockout', 'Champions']);
    expect(stageSteps('league').map(s => s.label)).toEqual(['Auction', 'League', 'Champions']);
    expect(currentStepIndex('groups_knockout', 'group_stage')).toBe(2);
    expect(currentStepIndex('knockout', 'knockout')).toBe(2);
    // A preset bracket goes straight from the group stage to the knockout.
    expect(stageSteps('groups_knockout', { preset: true }).map(s => s.label)).toEqual(['Auction', 'Group draw', 'Group stage', 'Knockout', 'Champions']);
    expect(currentStepIndex('groups_knockout', 'knockout', { preset: true })).toBe(3);
  });

  it('maps server codes to sentences', () => {
    expect(errorText(Object.assign(new Error('x'), { code: 'group_stage_incomplete' }))).toMatch(/Every group match/);
    expect(errorText(new Error('409 group_stage_incomplete'))).toMatch(/Every group match/);
    expect(errorText(new Error('drawCommand: not implemented yet'))).toMatch(/Not available yet/);
    expect(errorText(new Error('boom'))).toBe('boom');
  });

  it('merges a stored format over the default and writes the tiebreak note', () => {
    const f = mergeFormat({ groups: 3, schedule: { pitches: 2 } as never }, { win: 2, draw: 1, loss: 0 });
    expect(f.groups).toBe(3);
    expect(f.schedule.matchMinutes).toBe(20);
    expect(f.schedule.pitches).toBe(2);
    expect(f.points.win).toBe(2);
    expect(tiebreakNote(OWNER_FORMAT.tiebreakers)).toMatch(/^Level on points: goal difference, goals scored, .* drawing of lots\.$/);
  });
});

describe('bracket from the match graph', () => {
  it('builds semis -> final with the losers’ final apart', () => {
    const { all } = ownerKnockout();
    const groupMatch = match({ code: 'G-A-1', stage: 'group' });
    const b = buildBracket([...all, groupMatch]);
    expect(b.columns.map(c => [c.title, c.matches.map(m => m.code)])).toEqual([
      ['Semi-finals', ['SF1', 'SF2']],
      ['Final', ['F']],
    ]);
    expect(b.third?.code).toBe('3P');
    expect(b.champion).toBeNull();
  });

  it('names the champion once the final is completed (penalties count)', () => {
    const { all, F } = ownerKnockout();
    const done = { ...F, home_team: A, away_team: C, home_team_id: 'a', away_team_id: 'c', status: 'completed' as const, home_score: 1, away_score: 1, home_pens: 3, away_pens: 4, winner_team_id: 'c' };
    const b = buildBracket(all.map(m => (m.id === 'F' ? done : m)));
    expect(b.champion?.name).toBe('Kochi City');
    expect(b.runnerUp?.name).toBe('Kerala FC');
    expect(winnerSide(done)).toBe('away');
  });

  it('falls back to columns by stage without links', () => {
    const b = buildBracket([match({ stage: 'semi_final', code: 'SF1' }), match({ stage: 'semi_final', code: 'SF2' }), match({ stage: 'final', code: 'F' })]);
    expect(b.columns.map(c => c.title)).toEqual(['Semi-finals', 'Final']);
  });

  it('knows where winner and loser go, and says it', () => {
    const { all, SF1 } = ownerKnockout();
    expect(progression(SF1, all).winnerTo?.code).toBe('F');
    expect(progression(SF1, all).loserTo?.code).toBe('3P');
    const played = { ...SF1, status: 'completed' as const, home_score: 2, away_score: 2, home_pens: 4, away_pens: 3, winner_team_id: 'a' };
    expect(outcomeLine(played, all)).toBe('Kerala FC win 4–3 on penalties and go through to the final. Malabar United play the losers’ final.');
  });

  it('renders placeholders, penalties and the losers’ final', () => {
    const { all, SF1 } = ownerKnockout();
    const played = { ...SF1, status: 'completed' as const, home_score: 0, away_score: 0, home_pens: 4, away_pens: 3, winner_team_id: 'a' };
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <Bracket matches={all.map(m => (m.id === 'SF1' ? played : m))} format={OWNER_FORMAT} />
      </MemoryRouter>,
    );
    expect(html).toContain('Winner SF1');
    expect(html).toContain('Loser SF2');
    expect(html).toContain('(4–3 pens)');
    expect(html).toContain('Losers’ final');
  });

  it('explains the bracket before the knockout draw', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <Bracket matches={[]} format={OWNER_FORMAT} />
      </MemoryRouter>,
    );
    expect(html).toContain('top 2 of each group go to the semi-finals, paired by a live draw');
  });
});

describe('fixtures by stage and round', () => {
  it('splits group matches by round, then knockout stages in order', () => {
    const ms = [
      match({ stage: 'final', code: 'F' }),
      match({ stage: 'group', code: 'G-A-2', round: 2 }),
      match({ stage: 'group', code: 'G-A-1', round: 1 }),
      match({ stage: 'third_place', code: '3P' }),
      match({ stage: 'semi_final', code: 'SF1' }),
    ];
    expect(fixtureSections(ms).map(s => s.title)).toEqual(['Group stage · Round 1', 'Group stage · Round 2', 'Semi-finals', 'Losers’ final', 'Final']);
    expect(groupNameOf(ms[1], [])).toBe('Group A');
    expect(groupNameOf(match({ group_id: 'g1' }), [{ id: 'g1', name: 'B' }])).toBe('Group B');
  });

  it('one day: no dates in the titles; several days: each round carries its date', () => {
    const at = (d: number, h: number) => new Date(2026, 11, d, h).toISOString();
    const oneDay = [match({ code: 'G-A-1', round: 1, scheduled_at: at(13, 18) }), match({ stage: 'final', code: 'F', scheduled_at: at(13, 21) })];
    expect(fixtureSections(oneDay).map(s => s.title)).toEqual(['Group stage · Round 1', 'Final']);
    const twoDays = [
      match({ code: 'G-A-1', round: 1, scheduled_at: at(13, 18) }),
      match({ code: 'G-A-3', round: 2, scheduled_at: at(13, 19) }),
      match({ code: 'G-A-4', round: 2, scheduled_at: at(14, 18) }),
      match({ stage: 'final', code: 'F', scheduled_at: at(14, 21) }),
    ];
    expect(fixtureSections(twoDays).map(s => s.title)).toEqual([
      'Group stage · Round 1 · Sun 13 Dec',
      'Group stage · Round 2 · Sun 13 Dec / Mon 14 Dec',
      'Final · Mon 14 Dec',
    ]);
  });

  it('round-trips the kick-off input', () => {
    const iso = fromLocalInput('2026-12-12T14:30');
    expect(iso).not.toBeNull();
    expect(toLocalInput(iso)).toBe('2026-12-12T14:30');
    expect(fromLocalInput('')).toBeNull();
  });
});

describe('penalties', () => {
  it('needs two different numbers', () => {
    expect(parsePens('', '3')).toEqual({ problem: 'Enter both penalty scores.' });
    expect(parsePens('3', '3')).toEqual({ problem: 'A shoot-out cannot end level.' });
    expect(parsePens('5', '4')).toEqual({ home: 5, away: 4 });
    expect(isKnockoutFixture({ is_knockout: false, stage: 'semi_final' })).toBe(true);
    expect(isKnockoutFixture({ is_knockout: false, stage: 'group' })).toBe(false);
  });
});

describe('draw progress', () => {
  const groupState: GroupDrawState = {
    kind: 'group_draw',
    pots: [['c', 'd']],
    groups: [
      { id: 'gA', name: 'A' },
      { id: 'gB', name: 'B' },
    ],
    picks: [
      { seq: 1, team_id: 'a', group_id: 'gA', group_name: 'A', position: 2, pot: 1, at: '', by: null },
      { seq: 2, team_id: 'b', group_id: 'gB', group_name: 'B', position: 1, pot: 1, at: '', by: null },
    ],
    next_group_index: 0,
    done: false,
    started_at: '',
  };

  it('counts picks and names the last one', () => {
    expect(drawProgress(groupState)).toEqual({ made: 2, total: 4, left: 2, done: false });
    const names: Record<string, string> = { a: 'Kerala FC', b: 'Malabar United' };
    expect(lastPickText(groupState, id => names[id])).toBe('Malabar United → Group B · 1');
    expect(groupBoard(groupState, [2, 2])).toEqual([
      { id: 'gA', name: 'A', slots: [null, 'a'] },
      { id: 'gB', name: 'B', slots: ['b', null] },
    ]);
    expect(drawProgress(null).total).toBe(0);
  });

  it('counts a knockout draw by tie sides', () => {
    const ko: KnockoutDrawState = {
      kind: 'knockout_draw',
      mode: 'drawn',
      qualifiers: { '1A': 'a', '2A': 'b', '1B': 'c', '2B': 'd' },
      winnersPot: ['1B'],
      runnersPot: ['2A', '2B'],
      ties: [
        { code: 'SF1', home: { team_id: 'a', slot: '1A' }, away: null },
        { code: 'SF2', home: null, away: null },
      ],
      picks: [{ seq: 1, team_id: 'a', slot: '1A', tie: 'SF1', side: 'home', at: '', by: null }],
      done: false,
      started_at: '',
    };
    expect(drawProgress(ko)).toEqual({ made: 1, total: 4, left: 3, done: false });
    expect(lastPickText(ko, () => 'Kerala FC')).toBe('Kerala FC (Winner Group A) → SF1 home');
    expect(playedOf([{ stage: 'group', status: 'completed' }, { stage: 'group', status: 'live' }, { stage: 'final', status: 'scheduled' }] as never, 'group')).toEqual({
      played: 1,
      total: 2,
    });
  });
});

describe('format editor rules', () => {
  it('locks the structure after the group draw and the bracket after the knockout draw', () => {
    expect(formatLocks('setup')).toEqual({ structure: false, knockout: false, scheduleWarn: false, retime: false, rankingWarn: false });
    expect(formatLocks('group_stage').retime).toBe(true);
    expect(formatLocks('group_draw').retime).toBe(false);
    expect(formatLocks('group_draw').structure).toBe(true);
    expect(formatLocks('group_draw').knockout).toBe(false);
    expect(formatLocks('knockout_draw').knockout).toBe(true);
    expect(formatLocks('group_stage').rankingWarn).toBe(true);
  });

  it('checks manual pots', () => {
    const ids = ['a', 'b', 'c', 'd'];
    expect(potsProblem(potsFrom({ a: 0, b: 0, c: 1 }, ids, 2), ids, 2)).toBe('1 team not in a pot yet.');
    expect(potsProblem(potsFrom({ a: 0, b: 0, c: 0, d: 1 }, ids, 2), ids, 2)).toMatch(/Pot 1 has 3 teams/);
    expect(potsProblem(potsFrom({ a: 0, b: 0, c: 1, d: 1 }, ids, 2), ids, 2)).toBeNull();
  });

  it('keeps drawing of lots last', () => {
    const list = OWNER_FORMAT.tiebreakers;
    const last = list.length - 1;
    expect(moveTiebreaker(list, last, -1)).toBe(list);
    expect(moveTiebreaker(list, last - 1, 1)).toBe(list);
    expect(moveTiebreaker(list, 1, -1).slice(0, 2)).toEqual(['goal_difference', 'points']);
    expect(toggleTiebreaker(list, 'lots')).toBe(list);
    const withWins = toggleTiebreaker(list, 'wins');
    expect(withWins[withWins.length - 1]).toBe('lots');
    expect(withWins[withWins.length - 2]).toBe('wins');
    expect(toggleTiebreaker(withWins, 'wins')).toEqual(list);
  });

  it('cleans numbers and pitch names before saving', () => {
    const f = cleanFormat({ ...OWNER_FORMAT, groups: 9, tiebreakers: ['points'], schedule: { ...OWNER_FORMAT.schedule, pitches: 2, pitchNames: ['Main', ''], matchMinutes: NaN } }, 8);
    expect(f.groups).toBe(4);
    expect(f.tiebreakers).toEqual(['points', 'lots']);
    expect(f.schedule.pitchNames).toEqual(['Main', 'Turf 2']);
    expect(f.schedule.matchMinutes).toBe(20);
    // No match days: none stored (null clears them), no match-day fields added.
    expect(f.schedule.days).toBeNull();
    expect(f.schedule.breakMode).toBeUndefined();
  });

  it('match days: prefilled from the tournament, the next day, halves, cleaned', () => {
    expect(firstMatchDay({ tournament_date: '2026-12-13', start_time: '18:00:00', end_time: '22:00:00' })).toEqual({ date: '2026-12-13', start: '18:00', end: '22:00' });
    expect(firstMatchDay({ tournament_date: '2026-12-13', start_time: '21:00:00', end_time: '09:00:00' })).toEqual({ date: '2026-12-13', start: '21:00', end: '23:59' });
    expect(firstMatchDay(null, '2026-12-20T10:30', new Date(2026, 0, 1))).toEqual({ date: '2026-12-20', start: '10:30', end: '14:30' });
    const day = { date: '2026-12-31', start: '18:00', end: '22:00' };
    expect(nextMatchDay([day], day)).toEqual({ date: '2027-01-01', start: '18:00', end: '22:00' });
    expect(nextMatchDay([], day)).toBe(day);
    expect(halvesText(10)).toBe('2 × 5 min halves');
    expect(halvesText(NaN)).toBe('');
    const f = cleanFormat({ ...OWNER_FORMAT, schedule: { ...OWNER_FORMAT.schedule, matchMinutes: 10, days: [day], knockoutGapMinutes: 999 } }, 8);
    expect(f.schedule.days).toEqual([day]);
    expect(f.schedule.breakMode).toBe('fit');
    expect(f.schedule.knockoutGapMinutes).toBe(240);
  });

  it('the schedule editor: match days, halves, fit, the plan preview and the problem', () => {
    const settings = { max_teams: 8 } as never;
    const teams = Array.from({ length: 8 }, (_, i) => ({ id: `t${i}`, name: `Team ${i}` }));
    const fmt = (end: string) => ({
      ...OWNER_FORMAT,
      schedule: { ...OWNER_FORMAT.schedule, matchMinutes: 10, utcOffsetMinutes: 330, days: [{ date: '2026-12-13', start: '18:00', end }] },
    });
    const html = renderToStaticMarkup(<FormatSection tournamentId="t" initial={fmt('22:00')} stage="setup" teams={teams} settings={settings} onSaved={() => undefined} />);
    expect(html).toContain('data-testid="format-day"');
    expect(html).toContain('2 × 5 min halves');
    expect(html).toContain('Fit to the time');
    expect(html).toContain('16 matches · 10 min · 3 min breaks · Sun 13 Dec 6:00 PM–9:50 PM');
    expect(html).not.toContain('format-plan-problem');
    expect(html).not.toContain('data-testid="format-start"');
    expect(html).not.toContain('format-retime');
    const short = renderToStaticMarkup(<FormatSection tournamentId="t" initial={fmt('20:00')} stage="group_stage" teams={teams} settings={settings} onSaved={() => undefined} />);
    expect(short).toContain('the window is 120 min — add a pitch, a day, or shorten matches.');
    expect(short).toContain('Re-time unplayed fixtures');
    const classic = renderToStaticMarkup(<FormatSection tournamentId="t" initial={OWNER_FORMAT} stage="setup" teams={teams} settings={settings} onSaved={() => undefined} />);
    expect(classic).toContain('data-testid="format-start"');
    expect(classic).toContain('Add a match day');
    expect(classic).not.toContain('format-plan');
  });
});

describe('panels', () => {
  const live = (p: Partial<TournamentLive>): TournamentLive => ({
    loading: false,
    flow: null,
    format: OWNER_FORMAT,
    groups: [],
    standings: {},
    matches: [],
    groupStageComplete: false,
    ...p,
  });
  const html = (el: React.ReactElement) => renderToStaticMarkup(<MemoryRouter>{el}</MemoryRouter>);

  it('says groups are drawn live before the draw', () => {
    const out = html(<GroupStandings groups={[]} standings={{}} teams={[]} format={OWNER_FORMAT} stage="setup" />);
    expect(out).toContain('Groups are drawn live');
  });

  it('shows drawn teams at zero before the first match', () => {
    const rows = groupRows({ id: 'gA', name: 'A', teams: [{ team_id: 'b', position: 2 }, { team_id: 'a', position: 1 }] }, {}, { a: A, b: B });
    expect(rows.map(r => r.team_name)).toEqual(['Kerala FC', 'Malabar United']);
    expect(rows[0].points).toBe(0);
  });

  it('offers the group draw at setup with the summary', () => {
    const out = html(<TournamentPanel tournamentId="t" live={live({})} teams={[A, B, C, D, team('e', 'E'), team('f', 'F'), team('g', 'G'), team('h', 'H')]} path={s => s} />);
    expect(out).toContain('Start group draw');
    expect(out).toContain('2 groups of 4 · top 2 to the semi-finals');
    expect(out).toMatch(/aria-current="step"[^>]*>.*Auction/);
  });

  it('offers the knockout draw only when the group stage is complete', () => {
    const flow = { tournament_id: 't', stage: 'group_stage' as const, draw_state: null, updated_at: '' };
    const groupMatches = [{ stage: 'group', status: 'completed' }, { stage: 'group', status: 'scheduled' }] as never;
    const waiting = html(<TournamentPanel tournamentId="t" live={live({ flow, matches: groupMatches })} teams={[A, B]} path={s => s} />);
    expect(waiting).toContain('1 of 2 played');
    expect(waiting).toMatch(/data-testid="knockout-start"[^>]*disabled|disabled[^>]*data-testid="knockout-start"/);
    const ready = html(<TournamentPanel tournamentId="t" live={live({ flow, matches: groupMatches, groupStageComplete: true })} teams={[A, B]} path={s => s} />);
    expect(ready).toContain('Drawn live');
    expect(ready).not.toMatch(/disabled[^>]*data-testid="knockout-start"/);
  });

  it('offers to replay the fixtures reveal once fixtures exist (group stage, knockout)', () => {
    const flow = (stage: 'group_stage' | 'knockout') => ({ tournament_id: 't', stage, draw_state: null, updated_at: '' });
    const groupMatches = [{ stage: 'group', status: 'scheduled' }] as never;
    expect(html(<TournamentPanel tournamentId="t" live={live({ flow: flow('group_stage'), matches: groupMatches })} teams={[A, B]} path={s => s} />)).toContain('data-testid="fixtures-replay"');
    expect(html(<TournamentPanel tournamentId="t" live={live({ flow: flow('group_stage') })} teams={[A, B]} path={s => s} />)).not.toContain('fixtures-replay');
    const ko = [{ stage: 'semi_final', status: 'scheduled' }] as never;
    expect(html(<TournamentPanel tournamentId="t" live={live({ flow: flow('knockout'), matches: ko })} teams={[A, B]} path={s => s} />)).toContain('Replay fixtures reveal');
  });

  it('offers to replay the group draw once the groups are drawn', () => {
    const flow = (stage: 'group_stage' | 'knockout') => ({ tournament_id: 't', stage, draw_state: null, updated_at: '' });
    const groups = [{ id: 'gA', name: 'A', teams: [{ team_id: 'a', position: 1 }] }];
    expect(html(<TournamentPanel tournamentId="t" live={live({ flow: flow('group_stage'), groups })} teams={[A, B]} path={s => s} />)).toContain('data-testid="draw-replay"');
    expect(html(<TournamentPanel tournamentId="t" live={live({ flow: flow('knockout'), groups })} teams={[A, B]} path={s => s} />)).toContain('Replay group draw');
    expect(html(<TournamentPanel tournamentId="t" live={live({ flow: flow('group_stage') })} teams={[A, B]} path={s => s} />)).not.toContain('draw-replay');
  });

  it('preset bracket: no knockout draw step or button, the pairs shown instead', () => {
    const format = { ...OWNER_FORMAT, bracket: 'preset' as const, presetPairs: [['1A', '1B'], ['2A', '2B']] as [string, string][] };
    const flow = { tournament_id: 't', stage: 'group_stage' as const, draw_state: null, updated_at: '' };
    const out = html(<TournamentPanel tournamentId="t" live={live({ flow, format, groupStageComplete: true })} teams={[A, B]} path={s => s} />);
    expect(out).not.toContain('knockout-start');
    expect(out).not.toContain('Knockout draw');
    expect(out).toContain('1A v 1B, 2A v 2B');
  });
});
