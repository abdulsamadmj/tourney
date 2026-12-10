import { describe, expect, it } from 'vitest';
import { inviteRedirect, parseInviteFragment, withDestination } from '@/lib/inviteDestination';
import { captainLinkMessage } from '@/lib/captainLinkMessage';
import { nextTeamMatch } from '@/features/captain/nextMatch';
import type { Match } from '@/types/database.types';

const URL_ = 'https://tourney.example/invite#tok_abc123';

describe('invite links that open a chosen captain screen', () => {
  it('adds the destination to the fragment, never to the path or query', () => {
    expect(withDestination(URL_, 'auto')).toBe(URL_);
    expect(withDestination(URL_, 'lineup')).toBe('https://tourney.example/invite#tok_abc123&to=lineup');
    // Re-pointing a directed link replaces the destination.
    expect(withDestination(withDestination(URL_, 'lineup'), 'matches')).toBe('https://tourney.example/invite#tok_abc123&to=matches');
  });

  it('parses the token and destination; unknown destinations fall back to auto', () => {
    expect(parseInviteFragment('#tok_abc123')).toEqual({ token: 'tok_abc123', to: 'auto' });
    expect(parseInviteFragment('#tok_abc123&to=lineup')).toEqual({ token: 'tok_abc123', to: 'lineup' });
    expect(parseInviteFragment('#tok_abc123&to=https://evil.example')).toEqual({ token: 'tok_abc123', to: 'auto' });
    expect(parseInviteFragment('#tok_abc123&to=constructor')).toEqual({ token: 'tok_abc123', to: 'auto' });
  });

  it('redirects a captain to the chosen screen of the tournament the server named; other links go where the server said', () => {
    expect(inviteRedirect('/t/spacebar-cup/captain/squad', 'lineup')).toBe('/t/spacebar-cup/captain/lineup/next');
    expect(inviteRedirect('/t/spacebar-cup/captain/auction', 'matches')).toBe('/t/spacebar-cup/captain/fixtures');
    expect(inviteRedirect('/t/spacebar-cup/captain/squad', 'home')).toBe('/t/spacebar-cup/captain');
    expect(inviteRedirect('/t/spacebar-cup/captain/auction', 'auto')).toBe('/t/spacebar-cup/captain/auction');
    expect(inviteRedirect('/t/spacebar-cup/me', 'lineup')).toBe('/t/spacebar-cup/me');
    expect(inviteRedirect('/t/spacebar-cup/referee', 'lineup')).toBe('/t/spacebar-cup/referee');
    expect(inviteRedirect('/dashboard', 'lineup')).toBe('/dashboard');
  });

  it('the WhatsApp message says where the link opens', () => {
    const base = { captainName: 'Aibel', tournamentName: 'SpaceBar Cup', teamName: 'Mavericks FC', url: 'u' };
    expect(captainLinkMessage(base)).toContain('It opens your squad and the auction without a password.');
    expect(captainLinkMessage({ ...base, to: 'lineup' })).toContain('It opens the lineup of your next match without a password.');
  });
});

describe("the captain's next match", () => {
  const m = (id: string, status: Match['status'], at: string | null, n: number, home = 't1', away = 't2') =>
    ({ id, status, scheduled_at: at, match_number: n, home_team_id: home, away_team_id: away });
  it('a live match first, else the earliest scheduled one; none when all are played', () => {
    const list = [m('a', 'completed', '2026-12-13T12:30:00Z', 1), m('c', 'scheduled', '2026-12-13T13:30:00Z', 5), m('b', 'scheduled', '2026-12-13T13:00:00Z', 3), m('x', 'scheduled', '2026-12-13T12:00:00Z', 2, 't3', 't4')];
    expect(nextTeamMatch(list, 't1')?.id).toBe('b');
    expect(nextTeamMatch([...list, m('l', 'live', '2026-12-13T14:00:00Z', 9)], 't1')?.id).toBe('l');
    expect(nextTeamMatch([m('a', 'completed', null, 1)], 't1')).toBeNull();
  });
});
