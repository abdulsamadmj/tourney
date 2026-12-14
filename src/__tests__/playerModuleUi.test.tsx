/**
 * Player module UI pieces: the link message (the link is a secret, only in the message), the
 * discipline board ranks, and the profile stats grid (match stats only, never ratings).
 */
import React from 'react';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { playerLinkMessage, playerWhatsAppUrl, usesCaptainLink } from '@/features/player/PlayerLinkActions';
import { disciplineBoard } from '@/features/player/StatsPage';
import { PlayerStatsGrid } from '@/features/player/PlayerProfile';
import type { PlayerStats } from '@/lib/matchday/contract';

const stats = (id: string, over: Partial<PlayerStats> = {}): PlayerStats => ({
  player_id: id,
  team_id: null,
  matches: 0,
  starts: 0,
  goals: 0,
  assists: 0,
  own_goals: 0,
  penalties_scored: 0,
  yellow_cards: 0,
  red_cards: 0,
  wins: 0,
  clean_sheets: 0,
  ...over,
});

describe('player link message', () => {
  it('names the player, tournament and team, says what the link does', () => {
    const m = playerLinkMessage({ playerName: ' Asha ', tournamentName: 'Tourney Cup', teamName: 'Mavericks FC', url: 'https://x.test/invite#tok' });
    expect(m).toContain('Hi Asha, here is your player link for Tourney Cup (Mavericks FC): https://x.test/invite#tok');
    expect(m).toMatch(/change your photo/);
    expect(playerLinkMessage({ playerName: null, tournamentName: '', url: 'u' })).toContain('Hi, here is your player link for the tournament: u');
  });
  it('a captain-player gets their captain link (a captain is a player: one person, one account)', () => {
    const m = playerLinkMessage({ playerName: 'Asha', tournamentName: 'Tourney Cup', teamName: 'Mavericks FC', url: 'u', captain: true });
    expect(m).toContain('Hi Asha, here is your captain link for Tourney Cup (Mavericks FC): u');
    expect(m).toMatch(/signs you in as captain and opens your player page/);
    expect(usesCaptainLink({ is_captain: true })).toBe(true);
    expect(usesCaptainLink({ is_captain: false }, { player_id: 'p', kind: 'captain', active_sessions: 0, invite: null })).toBe(true);
    expect(usesCaptainLink({ is_captain: false }, { player_id: 'p', kind: 'player', active_sessions: 0, invite: null })).toBe(false);
    expect(usesCaptainLink({ is_captain: false })).toBe(false);
  });
  it('WhatsApp: the player chat with a usable number, else the share sheet', () => {
    expect(playerWhatsAppUrl('+919876500000', 'hi')).toBe('https://wa.me/919876500000?text=hi');
    expect(playerWhatsAppUrl(null, 'hi there')).toBe('https://wa.me/?text=hi%20there');
  });
});

describe('discipline board', () => {
  it('reds first, then yellows; equal records share a rank; clean players are left out', () => {
    const rows = disciplineBoard([stats('a', { yellow_cards: 2 }), stats('b', { red_cards: 1 }), stats('c', { yellow_cards: 2 }), stats('d'), stats('e', { yellow_cards: 1 })]);
    expect(rows.map(r => [r.stats.player_id, r.rank])).toEqual([
      ['b', 1],
      ['a', 2],
      ['c', 2],
      ['e', 4],
    ]);
  });
});

describe('PlayerStatsGrid', () => {
  it('shows goals, assists, apps, wins and the card counts; zeroes without stats', () => {
    const html = renderToStaticMarkup(<PlayerStatsGrid stats={stats('p', { goals: 4, assists: 3, matches: 5, wins: 2, yellow_cards: 1, starts: 3 })} showStarts />);
    const t = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    expect(t).toContain('4 Goals');
    expect(t).toContain('3 Assists');
    expect(t).toContain('5 Apps');
    expect(t).toContain('2 Wins');
    expect(t).toContain('3 starts');
    expect(t).toContain('1 yellow');
    expect(t).not.toMatch(/rating|OVR/i);
    expect(renderToStaticMarkup(<PlayerStatsGrid stats={null} />).replace(/<[^>]+>/g, ' ')).toMatch(/0\s+Goals/);
  });
});
