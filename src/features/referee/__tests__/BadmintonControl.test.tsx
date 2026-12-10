import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/ui/Toast';
import type { LiveMatch } from '@/lib/matchday/contract';
import type { BoardTeam } from '@/lib/matchday/refereeTypes';
import { addRally, badmintonSettings, newScore, type BadmintonScore } from '@/lib/sport/badminton';
import { MatchControl } from '../MatchControl';
import { MatchList } from '../MatchList';

// The crest reads the theme (a provider the static render has not set up): a plain stand-in.
vi.mock('@/components/ui/Crest', async importOriginal => ({
  ...(await importOriginal<typeof import('@/components/ui/Crest')>()),
  Crest: ({ name }: { name?: string | null }) => <span data-crest={name ?? ''} />,
}));

const settings = badmintonSettings({
  badminton: { courts: ['Court 1'], categories: [{ id: 'MS', name: "Men's Singles", kind: 'MS', doubles: false, rules: { best_of: 3, points_to_win: 21 } }] },
});

const team = (id: string, name: string, color: string): BoardTeam => ({
  id,
  name,
  slug: id,
  logo_url: null,
  primary_color: color,
  secondary_color: '#ffffff',
  players: [{ id: `p-${id}`, full_name: name, nickname: null, photo_url: id === 'h' ? 'https://example.test/h.jpg' : null, position: null, player_number: null, jersey_number: null }],
});
const teams = new Map([
  ['h', team('h', 'Arun Kumar', '#0044aa')],
  ['a', team('a', 'Bilal Rahman', '#ffcc00')],
]);

const play = (s: BadmintonScore, seq: string) => [...seq].reduce((x, c) => addRally(x, c === 'h' ? 'home' : 'away').score, s);

const match = (over: Partial<LiveMatch>): LiveMatch => ({
  match_id: 'm1',
  code: 'MS-R1-1',
  status: 'scheduled',
  home_team_id: 'h',
  away_team_id: 'a',
  home_score: 0,
  away_score: 0,
  home_pens: null,
  away_pens: null,
  clock: { period: null, running: false, started_at: null, elapsed_ms: 0, period_minutes: 10, base_minute: 0 },
  venue: 'Court 1',
  events: [],
  lineups: { home: null, away: null },
  stage: 'final',
  is_knockout: true,
  match_number: 1,
  scheduled_at: null,
  category: 'MS',
  ...over,
});

const render = (m: LiveMatch) =>
  renderToStaticMarkup(
    <MemoryRouter>
      <ToastProvider>
        <MatchControl match={m} teams={teams} backTo="/t/x/referee" onLive={() => {}} onReload={() => {}} badminton={settings} allMatches={[m]} />
      </ToastProvider>
    </MemoryRouter>,
  );

describe('badminton referee console', () => {
  it('asks for the toss before the start', () => {
    const html = render(match({}));
    expect(html).toContain('data-sport="badminton"');
    expect(html).toContain('Who serves first?');
    expect(html).toContain('Best of 3 · 21 points (cap 30)');
    expect(html).toContain('Men&#x27;s Singles');
    expect(html).toContain('data-testid="bad-toss-home"');
    expect(html).not.toContain('ref-clock');
  });

  it('shows points, games, the server and game point while live', () => {
    const s = play(newScore({ best_of: 3, points_to_win: 21 }, 'home'), 'h'.repeat(21) + 'a'.repeat(3) + 'h'.repeat(20));
    const html = render(match({ status: 'live', badminton: s, home_score: 1 }));
    expect(html).toMatch(/data-testid="bad-points-home"[^>]*>20</);
    expect(html).toMatch(/data-testid="bad-points-away"[^>]*>3</);
    expect(html).toContain('Games 1');
    expect(html).toContain('data-testid="bad-server-home"');
    expect(html).toContain('Right court');
    expect(html).toContain('Match point');
    expect(html).toContain('Game 2 of 3');
    expect(html).toContain('https://example.test/h.jpg');
  });

  it('shows the winner and Reopen once finished', () => {
    const s = play(newScore({ best_of: 1, points_to_win: 11 }, 'home'), 'a'.repeat(11));
    const html = render(match({ status: 'completed', badminton: s, away_score: 1, winner_team_id: 'a' }));
    expect(html).toContain('data-testid="bad-winner"');
    expect(html).toContain('data-testid="bad-reopen"');
    expect(html).toContain('Bilal Rahman won 11-0');
  });

  it('lists badminton matches with category, round and live points; football rows unchanged', () => {
    const s = play(newScore({ best_of: 3, points_to_win: 21 }, 'home'), 'hha');
    const m = match({ status: 'live', badminton: s });
    const list = (b: typeof settings | null) =>
      renderToStaticMarkup(
        <MemoryRouter>
          <MatchList matches={[m]} teams={teams} pathTo={id => `/r/${id}`} badminton={b} />
        </MemoryRouter>,
      );
    const html = list(settings);
    expect(html).toContain('data-category="MS"');
    expect(html).toContain('Men&#x27;s Singles · Final · Game 1 · Court 1 · MS-R1-1');
    expect(list(null)).not.toContain('data-category');
  });
});
