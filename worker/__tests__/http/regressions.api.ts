/**
 * WP7 regressions found during integration (docs/design/MULTI_TENANT.md section 7, WP7).
 * Each test runs on tournaments it creates, so the shared fixtures stay as seeded.
 */
import { describe, expect, it } from 'vitest';
import type { Auction } from '../../../src/types/database.types';
import { addPlayer, addTeamWithCaptain, createTournament, googleSignIn, signUp } from './harness';

describe('nominate keeps the per-tournament bid timer', () => {
  it('a timer saved in settings survives a nomination and a random draw', async () => {
    const owner = await signUp('timer');
    const { tournament } = await createTournament(owner, { timer_seconds: 20 });
    const T = tournament.id;
    const timer = async () => (await owner.get<Auction>(`/api/tournaments/${T}/auction`)).body.timer_seconds;
    expect(await timer()).toBe(20);

    expect((await owner.patch(`/api/tournaments/${T}/settings`, { timer_seconds: 45 })).status).toBe(200);
    await addTeamWithCaptain(owner, T);
    const p1 = await addPlayer(owner, T);
    await addPlayer(owner, T);

    const named = await owner.post(`/api/tournaments/${T}/auction/nominate`, { player_id: p1.id });
    expect(named.status).toBe(200);
    expect(await timer()).toBe(45);

    expect((await owner.post(`/api/tournaments/${T}/auction/unsold`, { player_id: p1.id })).status).toBe(200);
    const drawn = await owner.post(`/api/tournaments/${T}/auction/nominate`, { random: true });
    expect(drawn.status).toBe(200);
    expect(await timer()).toBe(45);

    // Leave nothing live: the platform-wide live-auction cap is shared by every API test.
    expect((await owner.post(`/api/tournaments/${T}/auction/status`, { status: 'paused' })).status).toBe(200);
  });
});

describe('captain emails are scoped to one tournament', () => {
  const headers = ['name', 'short_code', 'primary_color', 'secondary_color', 'captain_name', 'captain_email'];
  const rows = (email: string) => [
    { line: 2, values: { name: 'Red Lions', short_code: 'RL', primary_color: '#dc2626', secondary_color: '#fef2f2', captain_name: 'Asha Kumar', captain_email: email } },
  ];

  it('two organisers can import the same captain email; a duplicate inside one tournament is still caught', async () => {
    const email = `asha-${crypto.randomUUID().slice(0, 8)}@example.com`;
    const a = await signUp('email-a');
    const b = await signUp('email-b');
    const ta = (await createTournament(a)).tournament.id;
    const tb = (await createTournament(b)).tournament.id;

    const ra = await a.post<{ captains: number }>('/api/admin/import/teams', { tournament_id: ta, headers, records: rows(email) });
    expect(ra.status).toBe(201);
    // B must not learn that A's tournament has a captain with this email, nor be blocked by it.
    const rb = await b.post<{ captains: number }>('/api/admin/import/teams', { tournament_id: tb, headers, records: rows(email) });
    expect(rb.status).toBe(201);
    expect(rb.body.captains).toBe(1);

    // Same tournament: the email is already a captain there.
    const again = await a.post<{ code: string }>('/api/admin/import/teams', {
      tournament_id: ta,
      headers,
      records: [{ line: 2, values: { ...rows(email)[0].values, name: 'Other Lions', short_code: 'OL' } }],
    });
    expect(again.status).toBe(422);

    // The single-captain route follows the same rule.
    const team = await a.post<{ id: string }>('/api/teams', { tournament_id: ta, name: 'Blue Sharks' });
    expect((await a.post('/api/admin/captains', { team_id: team.body.id, display_name: 'Dup', email })).status).toBe(409);
    const teamB = await b.post<{ id: string }>('/api/teams', { tournament_id: tb, name: 'Blue Sharks' });
    const created = await b.post<{ email: string | null }>('/api/admin/captains', { team_id: teamB.body.id, display_name: 'Ok', email: `x-${email}` });
    expect(created.status).toBe(201);
    expect(created.body.email).toBe(`x-${email}`);
  });

  it("a captain's email does not block that person from signing up as an organiser", async () => {
    const a = await signUp('squat');
    const ta = (await createTournament(a)).tournament.id;
    const email = `future-organiser-${crypto.randomUUID().slice(0, 8)}@example.com`;
    expect((await a.post('/api/admin/import/teams', { tournament_id: ta, headers, records: rows(email) })).status).toBe(201);
    // The captain row keeps the address only on its profile; the organiser signs up with Google.
    const r = await googleSignIn({ sub: `sub-future-${crypto.randomUUID().slice(0, 8)}`, email, email_verified: true, name: 'Future Organiser' });
    expect(r.callback?.location).toBe('/new');
  });
});
