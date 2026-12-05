/**
 * POST /api/admin/captains/:id/invite/share: the auction console's per-team link button.
 * A new link must not sign the captain out or break links already handed out.
 */
import { describe, expect, it } from 'vitest';
import type { Team } from '../../../src/types/database.types';
import { Client, captain, createTournament, signUp } from './harness';

const tokenOf = (url: string) => url.split('#')[1] ?? '';
const signIn = (token: string) => new Client().post<{ redirect?: string }>('/api/auth/invite', { token });
const me = async (c: Client) => (await c.get<{ user: { id: string } | null }>('/api/auth/me')).body.user?.id ?? null;

describe('captain share link', () => {
  it('adds a working link without signing anyone out; only the oldest links retire', async () => {
    const owner = await signUp('share');
    const T = (await createTournament(owner)).tournament.id;
    const team = (await owner.post<Team>('/api/teams', { tournament_id: T, name: 'Mavericks FC' })).body;
    const first = await owner.post<{ captain_user_id: string; url: string }>('/api/admin/captains', { team_id: team.id, display_name: 'Aibel' });
    expect(first.status).toBe(201);
    const captainId = first.body.captain_user_id;
    const bidding = await captain(tokenOf(first.body.url));
    expect(await me(bidding)).toBe(captainId);

    const shared = await owner.post<{ url: string; team_name: string; captain_user_id: string }>(`/api/admin/captains/${captainId}/invite/share`, {});
    expect(shared.status).toBe(201);
    expect(shared.body.team_name).toBe('Mavericks FC');
    expect(shared.body.url).not.toBe(first.body.url);

    // The new link signs in and lands on the player list (no live auction); the captain already signed in stays in.
    const viaShare = await signIn(tokenOf(shared.body.url));
    expect(viaShare.status).toBe(200);
    expect(viaShare.body.redirect).toContain('/captain/squad');
    expect(await me(bidding)).toBe(captainId);
    // The first link still works.
    expect((await signIn(tokenOf(first.body.url))).status).toBe(200);

    // Five active links at most: after four more shares the first link retires, sessions stay.
    for (let i = 0; i < 4; i++) expect((await owner.post(`/api/admin/captains/${captainId}/invite/share`, {})).status).toBe(201);
    expect((await signIn(tokenOf(first.body.url))).status).not.toBe(200);
    expect((await signIn(tokenOf(shared.body.url))).status).toBe(200);
    expect(await me(bidding)).toBe(captainId);
  });

  it('only the tournament managers can make one', async () => {
    const owner = await signUp('share-owner');
    const T = (await createTournament(owner)).tournament.id;
    const team = (await owner.post<Team>('/api/teams', { tournament_id: T, name: 'Locked FC' })).body;
    const made = await owner.post<{ captain_user_id: string; url: string }>('/api/admin/captains', { team_id: team.id, display_name: 'Cap' });
    const id = made.body.captain_user_id;

    const stranger = await signUp('share-stranger');
    expect((await stranger.post(`/api/admin/captains/${id}/invite/share`, {})).status).toBe(404);
    const cap = await captain(tokenOf(made.body.url));
    expect([403, 404]).toContain((await cap.post(`/api/admin/captains/${id}/invite/share`, {})).status);
    expect((await new Client().post(`/api/admin/captains/${id}/invite/share`, {})).status).toBe(401);
  });
});
