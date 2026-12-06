import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Match, StandingsRow, Team } from '@/types/database.types';
import { markBadgeFailed, resetBadgeStore } from '@/features/auction/live/teamBadge';
import { Crest } from '@/components/ui/Crest';

// The crest reads the active theme's --bg; no theme provider in a unit test.
vi.mock('@/theme/ThemeProvider', () => ({ useTheme: () => ({ themeId: 'tinker' }) }));
vi.mock('@/features/tournament/TournamentContext', () => ({ useTournamentPath: () => (p = '') => `/t/demo${p}` }));
vi.mock('react-router-dom', () => ({
  Link: ({ to, children, ...rest }: { to: string; children: React.ReactNode }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
}));

const LOGO = '/samples/badges/red-titans.svg';
const team = (logo_url: string | null, name = 'Red Titans', id = 't1') =>
  ({ id, name, primary_color: '#c8102e', secondary_color: '#ffffff', logo_url }) as Team;

afterEach(() => resetBadgeStore());

describe('Crest (public pages): the club badge, bare', () => {
  it('logo: a bare <img alt=""> in the reserved square box, no monogram, no shape', () => {
    const html = renderToStaticMarkup(<Crest team={team(LOGO)} size={40} />);
    expect(html).toContain(`src="${LOGO}"`);
    expect(html).toContain('alt=""');
    expect(html).toContain('class="tf-badge-img ');
    expect(html).toContain('data-badge=""');
    // the box is reserved up front and never widened after load (no layout shift)
    expect(html).toContain('--crest-size:40px');
    expect(html).not.toContain('data-badge-shape');
    // no team-colour fill or edge behind the logo
    expect(html).not.toContain('--crest-fill');
    expect(html).not.toContain('--crest-edge');
    expect(html).not.toContain('>RT<');
    expect(html).toContain('aria-hidden="true"');
  });

  it('no logo (null, blank, "null"): the monogram', () => {
    for (const logo of [null, '  ', 'null']) {
      const html = renderToStaticMarkup(<Crest team={team(logo)} size={40} />);
      expect(html).toContain('>RT</span>');
      expect(html).not.toContain('<img');
      expect(html).not.toContain('data-badge');
    }
  });

  it('broken logo: falls back to the monogram', () => {
    markBadgeFailed(LOGO);
    const html = renderToStaticMarkup(<Crest team={team(LOGO)} size={40} />);
    expect(html).toContain('>RT</span>');
    expect(html).not.toContain('<img');
  });

  it('explicit logo prop wins over team.logo_url; logo={null} forces the monogram', () => {
    expect(renderToStaticMarkup(<Crest name="Red Titans" logo={LOGO} primary="#fff" size={60} />)).toContain(`src="${LOGO}"`);
    expect(renderToStaticMarkup(<Crest team={team(LOGO)} logo={null} />)).toContain('>RT</span>');
  });

  it('responsive size: any CSS length as the box', () => {
    const html = renderToStaticMarkup(<Crest team={team(LOGO)} size="var(--sb-crest)" />);
    expect(html).toContain('--crest-size:var(--sb-crest)');
  });

  it('title (no visible name): exposed as an image with that name', () => {
    const html = renderToStaticMarkup(<Crest team={team(LOGO)} title="Red Titans" />);
    expect(html).toContain('role="img"');
    expect(html).toContain('aria-label="Red Titans"');
    expect(html).not.toContain('aria-hidden');
  });
});

describe('public components show the badge', () => {
  it('StandingsTable: badge from the team, else the row team_logo', async () => {
    const { StandingsTable } = await import('@/components/ui/StandingsTable');
    const row = (team_id: string, team_name: string, team_logo: string | null) =>
      ({ team_id, team_name, team_logo, played: 0, won: 0, drawn: 0, lost: 0, goals_for: 0, goals_against: 0, goal_difference: 0, points: 0 }) as StandingsRow;
    const html = renderToStaticMarkup(
      <StandingsTable rows={[row('t1', 'Red Titans', null), row('t2', 'Blue Thunder', '/samples/badges/blue-thunder.svg')]} teams={[team(LOGO)]} />,
    );
    expect(html).toContain(`src="${LOGO}"`);
    expect(html).toContain('src="/samples/badges/blue-thunder.svg"');
  });

  it('Scoreboard: both badges in compact, default and hero variants (also on phones)', async () => {
    const { Scoreboard } = await import('@/components/ui/Scoreboard');
    const home = team(LOGO);
    const away = team('/samples/badges/golden-hawks.svg', 'Golden Hawks', 't2');
    const match = {
      id: 'm1', match_number: 1, stage: 'group', status: 'scheduled', home_team_id: 't1', away_team_id: 't2',
      home_team: home, away_team: away, home_score: 0, away_score: 0, scheduled_at: null, venue: 'Turf', events: [],
    } as unknown as Match;
    for (const size of ['compact', 'default', 'hero'] as const) {
      const html = renderToStaticMarkup(<Scoreboard match={match} size={size} />);
      expect(html, size).toContain(`src="${LOGO}"`);
      expect(html, size).toContain('src="/samples/badges/golden-hawks.svg"');
      expect(html, size).not.toMatch(/tf-crest hidden/);
    }
  });

  it('PlayerCard: the badge in the card body, the monogram on the photo corner', async () => {
    const { PlayerCard } = await import('@/components/ui/PlayerCard');
    const player = { id: 'p1', full_name: 'Vikram Seth', position: 'FWD', rating: 86, photo_url: null, player_number: 10 } as never;
    const withLogo = renderToStaticMarkup(<PlayerCard player={player} team={team(LOGO)} badgeLabel="Registered" />);
    expect(withLogo).toContain(`src="${LOGO}"`);
    expect(withLogo).not.toContain('absolute right-2.5 top-2.5');
    const mono = renderToStaticMarkup(<PlayerCard player={player} team={team(null)} badgeLabel="Registered" />);
    expect(mono).toContain('absolute right-2.5 top-2.5');
    expect(mono).toContain('>RT</span>');
  });
});
