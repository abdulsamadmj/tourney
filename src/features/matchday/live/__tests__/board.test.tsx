/**
 * The live match board on the dashboard switcher (TournamentStage): shown while a match is live
 * (one match: scoreboard, lineups, timeline newest first; two: split view, the viewer's first),
 * the stage board otherwise, and never without the live feed wired.
 */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { mockLive } from '@/features/tournament/live/mock';
import { TournamentStage } from '@/features/tournament/live/visuals/TournamentStage';
import { MOCK_LIVE_PLAYERS, mockMatchA, mockMatchB } from '../mock';
import type { LiveMatch } from '@/lib/matchday/contract';

vi.mock('@/theme/ThemeProvider', () => ({ useTheme: () => ({ themeId: 'deadline-day', experience: { meta: { id: 'deadline-day' } } }) }));

const NOW = Date.parse('2026-12-12T10:00:00Z');
const render = (liveMatches: LiveMatch[] | undefined, variant: 'stage' | 'phone' = 'stage', myTeamId: string | null = null) => {
  const live = mockLive('group_stage', 8, NOW);
  return renderToStaticMarkup(
    <TournamentStage variant={variant} live={live} teamsById={live.teamsById} myTeamId={myTeamId} reducedMotion={false} liveMatches={liveMatches} players={MOCK_LIVE_PLAYERS} />
  );
};

describe('live match board', () => {
  it('one live match: scoreboard, clock, both lineups, the timeline newest first', () => {
    const html = render([mockMatchA(8, NOW)]);
    expect(html).toContain('data-tournament-stage="live_match"');
    expect(html).toContain('data-tournament-board="live-match"');
    expect(html).toContain('Neon Strikers');
    expect(html).toContain('Blue Thunder');
    expect(html).toContain('Group B · Turf 1');
    expect(html).toContain('1st half');
    expect(html).toContain('Neon Strikers lineup');
    expect(html).toContain('Blue Thunder lineup');
    const goalAt = html.indexOf('Adil Rahman', html.indexOf('lm-tl'));
    const chanceAt = html.indexOf('Chance', html.indexOf('lm-tl'));
    expect(goalAt).toBeGreaterThan(-1);
    expect(goalAt).toBeLessThan(chanceAt); // newest on top
    expect(html).toContain("Arjun Menon 8&#x27;");
    expect(html).not.toMatch(/rating/i);
  });

  it('two live matches: the split view, the viewer first', () => {
    const html = render([mockMatchA(8, NOW), mockMatchB(NOW)], 'phone', 'tm-red');
    expect(html).toContain('data-count="2"');
    expect(html).toContain('matches on now');
    expect(html.indexOf('Red Titans')).toBeLessThan(html.indexOf('Neon Strikers'));
  });

  it('no live match, or the feed not wired: the stage board', () => {
    expect(render([])).toContain('data-tournament-stage="group_stage"');
    expect(render(undefined)).toContain('Live now');
  });
});
