import { describe, expect, it } from 'vitest';
import { chroma, matchPaint } from '@/features/matchday/live/momentFx';
import { MATCH_SAMPLES, momentCues, momentSampleUrls, themeSounds } from '@/features/matchday/live/cues';
import { clipRequestOf } from '@/features/matchday/live/clip';
import { nextKickoff } from '@/lib/announcer/useMatchNarration';

describe('match moment colours', () => {
  it('the most vivid team colour leads, never a near-white second', () => {
    // FC Coma: blue with a near-white second; Switch FC: red with a pale cyan second.
    expect(matchPaint({ primary_color: '#12508b', secondary_color: '#fef2f2' }, '#0a0a0a').fill).toBe('#12508b');
    // FC Barca: a near-black navy main colour is lifted to a clear blue (yellow stays the accent).
    const barca = matchPaint({ primary_color: '#0f172a', secondary_color: '#facc15' }, '#0a0a0a');
    expect(barca.second).toBe('#facc15');
    expect(parseInt(barca.fill.slice(5, 7), 16)).toBeGreaterThan(parseInt(barca.fill.slice(1, 3), 16)); // blue, not black or yellow
    // A pale accent becomes a lighter shade of the lead (stays in the team's hue).
    const p = matchPaint({ primary_color: '#c8102e', secondary_color: '#ecfeff' }, '#0a0a0a');
    expect(p.fill).toBe('#c8102e');
    expect(chroma(p.second)).toBeGreaterThan(0.2);
  });
  it('a black and white team keeps the stage paint', () => {
    const p = matchPaint({ primary_color: '#111111', secondary_color: '#ffffff' }, '#0a0a0a');
    expect(chroma(p.fill)).toBeLessThan(0.25);
  });
});

describe('match moment cue sheets', () => {
  it('a goal has the net, the roar and the theme accent at the impact; the whistles are real recordings', () => {
    const goal = momentCues('goal', { theme: 'home-colours' });
    expect(goal.some(c => c.src === MATCH_SAMPLES.boom && c.at === 0)).toBe(true);
    expect(goal.some(c => c.src === themeSounds('home-colours').roar && c.at === 0)).toBe(true);
    expect(goal.some(c => c.src === themeSounds('home-colours').accent)).toBe(true);
    expect(momentCues('kickoff')[0].src).toBe(MATCH_SAMPLES.whistleLong);
    expect(momentCues('full_time')[0].src).toBe(MATCH_SAMPLES.whistleFullTime);
    expect(momentCues('red').find(c => c.src === MATCH_SAMPLES.whistleShort)!.at).toBeLessThan(0);
  });
  it('each theme brings its own accent; unknown themes fall back; small moments stay synth', () => {
    expect(themeSounds('hammer').accent).toContain('hammer/fanfare');
    expect(themeSounds('nope')).toEqual(themeSounds('home-colours'));
    expect(momentCues('sub')).toEqual([]);
    expect(momentCues('ticker')).toEqual([]);
    expect(momentSampleUrls('pit-wall')).toContain(themeSounds('pit-wall').roar);
  });
});

describe('clip mode', () => {
  it('parses the recorder requests', () => {
    expect(clipRequestOf('?clip=ev:m1:e2')).toEqual({ type: 'event', matchId: 'm1', eventId: 'e2' });
    expect(clipRequestOf('?clip=stage:knockout')).toEqual({ type: 'stage', stage: 'knockout' });
    expect(clipRequestOf('?clip=stage:completed')).toEqual({ type: 'stage', stage: 'completed' });
    expect(clipRequestOf('?clip=nope')).toBeNull();
    expect(clipRequestOf('')).toBeNull();
  });
});

describe('narrator: the next kick-off is rendered ahead', () => {
  const m = (code: string, at: string, status = 'scheduled', home: string | null = 'h', away: string | null = 'a') => ({ code, status, home_team_id: home, away_team_id: away, scheduled_at: at, venue: 'Turf 1' });
  it('the earliest scheduled match with both teams', () => {
    expect(nextKickoff([m('G-A-2', '2026-12-13T12:45:00Z'), m('G-A-1', '2026-12-13T12:30:00Z'), m('G-B-1', '2026-12-13T12:00:00Z', 'completed')])?.code).toBe('G-A-1');
    expect(nextKickoff([m('SF1', '2026-12-13T15:30:00Z', 'scheduled', null, null)])).toBeNull();
  });
});

describe('knockout reveal palette', () => {
  it('the fixtures’ team colours, most vivid of each, distinct, accent for the rest', async () => {
    const { revealPalette } = await import('@/features/tournament/live/visuals/FixturesReveal');
    const teams = {
      coma: { id: 'coma', name: 'FC Coma', primary_color: '#12508b', secondary_color: '#fef2f2' },
      barca: { id: 'barca', name: 'FC Barca', primary_color: '#0f172a', secondary_color: '#facc15' },
    } as never;
    const p = revealPalette([{ home: 'coma', away: 'barca' }, { home: null, away: null }], teams, '#0a0a0a');
    expect(p[0]).toBe('#12508b');
    expect(p[1]).not.toBe('#facc15'); // Barca's lifted navy, not its yellow
    expect(p.slice(2)).toEqual(['var(--accent)', 'var(--accent)']);
  });
});

describe('up next lineups', () => {
  it("the captain's lineup when set, else the squad in order on a 2-2-2-1", async () => {
    const { upNextLineup, FALLBACK_SPOTS } = await import('@/features/matchday/live/upNext');
    const set = { match_id: 'm', team_id: 't', starters: [{ player_id: 'p9', x: 0.5, y: 0.5 }], bench: [], captain_player_id: 'p9', shape: null, updated_at: '', updated_by: null };
    expect(upNextLineup(set, ['p1'], 'm', 't')).toEqual({ lineup: set, set: true });
    const squad = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8'];
    const f = upNextLineup(null, squad, 'm', 't')!;
    expect(f.set).toBe(false);
    expect(f.lineup.shape).toBe('2-2-2-1');
    expect(f.lineup.starters.map(s => s.player_id)).toEqual(squad.slice(0, 7));
    expect(f.lineup.starters[6]).toMatchObject(FALLBACK_SPOTS[6]); // the keeper, last in the list
    expect(f.lineup.bench).toEqual(['p8']);
    expect(upNextLineup(null, [], 'm', 't')).toBeNull();
  });
});

describe('captain, stats and the 12-hour clock', () => {
  it('goals, assists, own goals and cards per player', async () => {
    const { matchStats } = await import('@/features/matchday/lineup/stats');
    const s = matchStats([
      { kind: 'goal', player_id: 'a', assist_player_id: 'b' },
      { kind: 'goal', player_id: 'a', assist_player_id: null },
      { kind: 'penalty_goal', player_id: 'c', assist_player_id: null },
      { kind: 'own_goal', player_id: 'd', assist_player_id: null },
      { kind: 'yellow_card', player_id: 'e', assist_player_id: null },
      { kind: 'second_yellow', player_id: 'e', assist_player_id: null },
      { kind: 'red_card', player_id: 'f', assist_player_id: null },
    ] as never);
    expect(s.a.goals).toBe(2);
    expect(s.b.assists).toBe(1);
    expect(s.c.goals).toBe(1);
    expect(s.d.ownGoals).toBe(1);
    expect(s.e).toMatchObject({ yellow: 1, red: 1 });
    expect(s.f.red).toBe(1);
  });
  it('the true captain: the team decides, a stale assignment does not', async () => {
    const { isCaptainMember, markCaptain } = await import('@/lib/teamCaptain');
    const team = { captain_player_id: 'p2' };
    expect(isCaptainMember({ player_id: 'p2', assignment_type: 'pre_registered' }, team)).toBe(true);
    expect(isCaptainMember({ player_id: 'p1', assignment_type: 'captain' }, team)).toBe(false);
    expect(isCaptainMember({ player_id: 'p1', assignment_type: 'captain' })).toBe(true);
    const marked = markCaptain([{ player_id: 'p1', assignment_type: 'captain' }, { player_id: 'p2', assignment_type: 'auction_acquired' }], team);
    expect(marked.map(m => m.assignment_type)).toEqual(['pre_registered', 'captain']);
  });
  it('12-hour times', async () => {
    const { clock12, hhmm12 } = await import('@/lib/clock12');
    expect(clock12(18, 0)).toBe('6:00 PM');
    expect(clock12(0, 5)).toBe('12:05 AM');
    expect(clock12(12, 30)).toBe('12:30 PM');
    expect(hhmm12('21:45')).toBe('9:45 PM');
  });
});

describe('lineup reveal', () => {
  it('home first: crest, then one player per step; then away; cues for every landing', async () => {
    const { revealPlan, REVEAL_CREST_MS, REVEAL_STEP_MS } = await import('@/features/matchday/lineup/reveal');
    const { lineupRevealCues, MATCH_SAMPLES } = await import('@/features/matchday/live/cues');
    const p = revealPlan(7, 7);
    expect(p.home.crestAt).toBe(0);
    expect(p.home.players[0]).toBe(REVEAL_CREST_MS);
    expect(p.home.players[6] - p.home.players[5]).toBe(REVEAL_STEP_MS);
    expect(p.away.crestAt).toBeGreaterThan(p.home.players[6]);
    expect(p.end).toBeGreaterThan(p.away.players[6]);
    const cues = lineupRevealCues(p, 2);
    expect(cues.filter(c => c.src === MATCH_SAMPLES.slam)).toHaveLength(14);
    expect(cues.filter(c => c.src === MATCH_SAMPLES.crest)).toHaveLength(2);
  });
});
