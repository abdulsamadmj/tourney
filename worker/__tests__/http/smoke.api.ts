/** Harness smoke test (WP0): the seeded fixtures and the session helpers work against wrangler dev. */
import { describe, expect, it } from 'vitest';
import type { SessionPayload, TournamentBundle } from '../../../src/types/tenancy';
import { anon, captain, fixtures, login } from './harness';

describe('API harness', () => {
  it('serves the signed-out session payload with config', async () => {
    const r = await anon().get<SessionPayload>('/api/auth/me');
    expect(r.status).toBe(200);
    expect(r.body.user).toBeNull();
    expect(r.body.memberships).toEqual([]);
    expect(r.body.config.default_tournament_slug).toBe(fixtures.TA.slug);
    // Sign-up (a first Google sign-in) is open; Google is on in the fixtures: the only organiser sign-in.
    expect(r.body.config.signup).toBe('open');
    expect(r.body.config.google).toBe(true);
  });

  it('signs organisers in with their memberships', async () => {
    const a = await login(fixtures.A);
    const me = await a.get<SessionPayload>('/api/auth/me');
    expect(me.body.user?.id).toBe(fixtures.A.userId);
    expect(me.body.memberships.map(m => [m.slug, m.role])).toEqual([[fixtures.TA.slug, 'owner']]);
    const a2 = await login(fixtures.A2);
    expect((await a2.get<SessionPayload>('/api/auth/me')).body.memberships.map(m => m.role)).toEqual(['admin']);
  });

  it('signs captains in through the invite link, bound to their tournament', async () => {
    const ca = await captain(fixtures.captainA.inviteToken);
    const me = await ca.get<SessionPayload>('/api/auth/me');
    expect(me.body.profile?.role).toBe('captain');
    expect(me.body.captainTournament?.slug).toBe(fixtures.TA.slug);
    expect(me.body.captainTeam?.id).toBe(fixtures.captainA.teamId);
  });

  it('returns the viewer role with the tournament', async () => {
    const pub = await anon().get<TournamentBundle>(`/api/tournament?slug=${fixtures.TA.slug}`);
    expect(pub.status).toBe(200);
    expect(pub.body.viewer).toEqual({ role: null, team_id: null });
    const a = await login(fixtures.A);
    expect((await a.get<TournamentBundle>(`/api/tournament?slug=${fixtures.TA.slug}`)).body.viewer.role).toBe('owner');
    const ca = await captain(fixtures.captainA.inviteToken);
    expect((await ca.get<TournamentBundle>(`/api/tournament?slug=${fixtures.TA.slug}`)).body.viewer).toEqual({
      role: 'captain',
      team_id: fixtures.captainA.teamId,
    });
  });

  it('hides the private tournament from strangers and shows it to its owner', async () => {
    const teamsPath = `/api/tournaments/${fixtures.TB.id}/teams`;
    expect((await anon().get(teamsPath)).status).toBe(404);
    const b = await login(fixtures.B);
    const r = await b.get<unknown[]>(teamsPath);
    expect(r.status).toBe(200);
    expect(r.body).toHaveLength(2);
  });

  it('opens a realtime socket with the session cookie', async () => {
    const b = await login(fixtures.B);
    const ws = b.ws(`/api/realtime/${fixtures.TB.id}?topics=auction`);
    const opened = await new Promise<boolean>(ok => {
      ws.addEventListener('open', () => ok(true));
      ws.addEventListener('error', () => ok(false));
      setTimeout(() => ok(false), 10_000);
    });
    ws.close();
    expect(opened).toBe(true);
  });
});
