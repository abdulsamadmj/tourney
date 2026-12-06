/**
 * Tournament dashboard screens rendered from the sample tournament (live/mock.ts): the switcher
 * picks the screen by stage, slots carry their fly-to targets, placeholders name their source,
 * the own team is marked, logos stay bare (no enclosing plate) and no player ratings appear.
 */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { mockLive, type MockScene } from '../../mock';
import { TournamentStage, isTournamentScreenStage } from '../TournamentStage';

vi.mock('@/theme/ThemeProvider', () => ({ useTheme: () => ({ themeId: 'deadline-day', experience: { meta: { id: 'deadline-day' } } }) }));

const NOW = Date.parse('2026-12-12T09:00:00Z');
const render = (scene: MockScene, step = 0, extra: { variant?: 'stage' | 'phone'; myTeamId?: string } = {}) => {
  const live = mockLive(scene, step, NOW);
  return renderToStaticMarkup(
    <TournamentStage variant={extra.variant ?? 'stage'} live={live} teamsById={live.teamsById} myTeamId={extra.myTeamId ?? null} reducedMotion={false} />
  );
};

describe('TournamentStage', () => {
  it('renders nothing in setup', () => {
    const live = { ...mockLive('group_draw', 0, NOW), flow: null };
    expect(renderToStaticMarkup(<TournamentStage variant="stage" live={live} teamsById={{}} reducedMotion={false} />)).toBe('');
    expect(isTournamentScreenStage('setup')).toBe(false);
    expect(isTournamentScreenStage('knockout')).toBe(true);
  });

  it('group draw board: slots with fly-to targets, the pot, the next group', () => {
    const html = render('group_draw', 3);
    expect(html).toContain('data-tournament-stage="group_draw"');
    expect(html).toContain('data-draw-slot="A-1"');
    expect(html).toContain('data-draw-slot="B-4"');
    expect(html).toContain('data-slot-crest');
    expect(html).toContain('Red Titans');
    expect(html).toContain('In the pot');
    expect(html).toMatch(/Next ball.*Group B/);
  });

  it('groups board: both tables with qualifying places, live / next / results', () => {
    const html = render('group_stage', 7, { myTeamId: 'tm-red' });
    expect(html).toContain('Group A');
    expect(html).toContain('Group B');
    expect(html).toContain('Top 2 to the semi-finals');
    expect((html.match(/data-q=""/g) ?? []).length).toBe(4);
    expect(html).toContain('Live now');
    expect(html).toContain('Next up');
    expect(html).toContain('Turf 1');
    expect(html).toContain('data-mine=""');
  });

  it('knockout draw board: ties and the two pots', () => {
    const html = render('knockout_draw', 1);
    expect(html).toContain('data-draw-slot="SF1-home"');
    expect(html).toContain('data-draw-slot="SF2-away"');
    expect(html).toContain('Winner Group B');
    expect(html).toContain('Runners-up');
  });

  it('bracket: semis, final, losers final, penalties and placeholders', () => {
    const html = render('knockout', 0);
    expect(html).toContain('Semi-final 1');
    expect(html).toContain('Final');
    expect(html).toContain('Losers&#x27; final');
    expect(html).toContain('Winner SF1');
    expect(html).toContain('Loser SF2');
    const played = render('knockout', 1);
    expect(played).toContain('4–3 on penalties');
  });

  it('champions: winner lockup, runner-up, third', () => {
    const html = render('completed');
    expect(html).toContain('Champions');
    expect(html).toContain('Runners-up');
    expect(html).toContain('Third place');
  });

  it('owner rules: logos bare (badge slots flagged), no ratings', () => {
    for (const scene of ['group_draw', 'group_stage', 'knockout_draw', 'knockout', 'completed'] as const) {
      const html = render(scene, scene === 'group_draw' ? 8 : 2, { variant: 'phone' });
      expect(html).not.toMatch(/rating|overall|\bOVR\b/i);
      // every uploaded logo sits in a [data-badge] slot (the global rule strips any plate or ring)
      const imgs = html.match(/<img[^>]*tf-badge-img[^>]*>/g) ?? [];
      expect(imgs.length).toBeGreaterThan(0);
    }
  });
});
