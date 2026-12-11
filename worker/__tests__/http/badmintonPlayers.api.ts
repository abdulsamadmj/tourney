/**
 * Players in a badminton tournament (src/lib/sport/sport.ts: no squads, no auction): created and
 * edited without a position (stored as ALL_ROUNDER, never shown), and players.csv without the
 * position column, everyone pre-registered. Football still requires a position.
 */
import { describe, expect, it } from 'vitest';
import type { AuctionPlayer, Player } from '../../../src/types/database.types';
import { createTournament, signUp } from './harness';

type ErrorBody = { error: string; code: string };

describe('badminton players', () => {
  it('a player needs no position in badminton; football still refuses one without', async () => {
    const owner = await signUp('shuttle-players');
    const B = (await createTournament(owner, { sport: 'badminton' })).tournament.id;
    const F = (await createTournament(owner)).tournament.id;

    const made = await owner.post<Player>('/api/players', { tournament_id: B, full_name: 'Arun Nair', registration_status: 'pre_registered', phone: '98765 00011' });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body).toMatchObject({ full_name: 'Arun Nair', position: 'ALL_ROUNDER', registration_status: 'pre_registered', phone: '+919876500011' });

    // Edits send no position, status or team: the player keeps them.
    const edited = await owner.patch<Player>(`/api/players/${made.body.id}`, { full_name: 'Arun N', nickname: 'AN', phone: null });
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    expect(edited.body).toMatchObject({ full_name: 'Arun N', nickname: 'AN', position: 'ALL_ROUNDER', registration_status: 'pre_registered', phone: null });

    const football = await owner.post<ErrorBody>('/api/players', { tournament_id: F, full_name: 'No Position' });
    expect([football.status, football.body.error]).toEqual([400, 'position is required']);
  });

  it('players.csv without positions: pre-registered, never in the auction; auction_pool is refused', async () => {
    const owner = await signUp('shuttle-csv');
    const B = (await createTournament(owner, { sport: 'badminton' })).tournament.id;

    const bad = await owner.post<ErrorBody>('/api/admin/import/players', {
      tournament_id: B,
      headers: ['full_name', 'registration_status'],
      records: [{ line: 2, values: { full_name: 'Pool Player', registration_status: 'auction_pool' } }],
    });
    expect(bad.status, JSON.stringify(bad.body)).toBe(422);

    const r = await owner.post<{ created: number; pre_registered: number; auction_pool: number }>('/api/admin/import/players', {
      tournament_id: B,
      headers: ['full_name', 'nickname'],
      records: [
        { line: 2, values: { full_name: 'Meera Pillai', nickname: 'Meeru' } },
        { line: 3, values: { full_name: 'Rahul Menon', nickname: '' } },
      ],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({ created: 2, pre_registered: 2, auction_pool: 0 });
    const players = (await owner.get<Player[]>(`/api/tournaments/${B}/players`)).body;
    expect(players.map(p => [p.full_name, p.position, p.registration_status]).sort()).toEqual([
      ['Meera Pillai', 'ALL_ROUNDER', 'pre_registered'],
      ['Rahul Menon', 'ALL_ROUNDER', 'pre_registered'],
    ]);
    expect((await owner.get<AuctionPlayer[]>(`/api/tournaments/${B}/auction-players`)).body).toEqual([]);
  });
});
