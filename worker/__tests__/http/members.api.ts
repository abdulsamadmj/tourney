/**
 * WP2: co-admins: invite -> preview -> accept -> permissions, reuse, revoke, leave / remove, caps.
 * Security matrix rows 25-28 and 31 (docs/design/MULTI_TENANT.md section 8.2), run on tournaments
 * created here so the shared fixtures keep their memberships.
 */
import { describe, expect, it } from 'vitest';
import type {
  AcceptedInvite,
  MemberInviteLink,
  MemberInvitePreview,
  MembersList,
  SessionPayload,
  TournamentBundle,
} from '../../../src/types/tenancy';
import { type Client, anon, captain, createTournament, fixtures, login, signUp } from './harness';

type ErrorBody = { error: string; code: string };
type Organiser = Awaited<ReturnType<typeof signUp>>;

const tokenOf = (link: MemberInviteLink) => link.url.split('#')[1] ?? '';

async function invite(owner: Client, tournamentId: string, label?: string): Promise<MemberInviteLink> {
  const r = await owner.post<MemberInviteLink>(`/api/tournaments/${tournamentId}/member-invites`, label ? { label } : {});
  expect(r.status).toBe(201);
  return r.body;
}

async function setup(tag: string): Promise<{ owner: Organiser; id: string; slug: string; name: string }> {
  const owner = await signUp(tag);
  const t = await createTournament(owner);
  return { owner, id: t.tournament.id, slug: t.tournament.slug, name: t.tournament.name };
}

describe('co-admin invite flow', () => {
  it('invite -> preview -> accept gives co-admin rights, not owner rights', async () => {
    const { owner, id, slug, name } = await setup('flow');
    const link = await invite(owner, id, 'Treasurer');
    expect(link).toMatchObject({ label: 'Treasurer', state: 'active' });
    expect(link.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/join#[A-Za-z0-9_-]{43}$/);

    const preview = await anon().post<MemberInvitePreview>('/api/member-invites/preview', { token: tokenOf(link) });
    expect(preview.status).toBe(200);
    const ownerName = (await owner.get<SessionPayload>('/api/auth/me')).body.profile?.display_name;
    expect(preview.body).toEqual({ tournament: { name, slug, logo_url: null }, role: 'admin', inviter_name: ownerName });

    const helper = await signUp('helper');
    expect((await helper.get(`/api/tournaments/${id}/members`)).status).toBe(403);
    const accepted = await helper.post<AcceptedInvite>('/api/member-invites/accept', { token: tokenOf(link) });
    expect(accepted.status).toBe(200);
    expect(accepted.body).toEqual({ tournament: { id, slug, name }, role: 'admin' });

    // Same session, next request: the membership is there.
    expect((await helper.get<SessionPayload>('/api/auth/me')).body.memberships.map(m => [m.slug, m.role])).toEqual([[slug, 'admin']]);
    expect((await helper.get<TournamentBundle>(`/api/tournament?slug=${slug}`)).body.viewer.role).toBe('admin');
    const list = await helper.get<MembersList>(`/api/tournaments/${id}/members`);
    expect(list.status).toBe(200);
    expect(list.body.invites).toEqual([]); // invites are for the owner only
    expect(list.body.members.map(m => [m.role, m.is_you])).toEqual([
      ['owner', false],
      ['admin', true],
    ]);
    expect(list.body.members[1].email).toBe(helper.email);

    // Owner-only actions stay closed to the co-admin (row 25).
    expect((await helper.post(`/api/tournaments/${id}/member-invites`, {})).status).toBe(403);
    expect((await helper.del(`/api/tournaments/${id}`, { confirm_name: name })).status).toBe(403);
    expect((await helper.post(`/api/tournaments/${id}/transfer`, { user_id: helper.userId })).status).toBe(403);

    const ownerView = (await owner.get<MembersList>(`/api/tournaments/${id}/members`)).body;
    expect(ownerView.invites.map(i => [i.id, i.state])).toEqual([[link.id, 'accepted']]);
  });

  it('a used link cannot be used again (row 27)', async () => {
    const { owner, id } = await setup('reuse');
    const link = await invite(owner, id);
    const first = await signUp('first');
    expect((await first.post('/api/member-invites/accept', { token: tokenOf(link) })).status).toBe(200);
    const second = await signUp('second');
    const again = await second.post<ErrorBody>('/api/member-invites/accept', { token: tokenOf(link) });
    expect([again.status, again.body.code]).toEqual([401, 'invite_used']);
    const preview = await anon().post<ErrorBody>('/api/member-invites/preview', { token: tokenOf(link) });
    expect([preview.status, preview.body.code]).toEqual([401, 'invite_used']);
    expect((await second.get(`/api/tournaments/${id}/members`)).status).toBe(403);
  });

  it('an existing member accepting leaves the link usable for someone else', async () => {
    const { owner, id } = await setup('already');
    const link = await invite(owner, id);
    expect((await owner.post('/api/member-invites/accept', { token: tokenOf(link) })).status).toBe(200);
    const newcomer = await signUp('newcomer');
    expect((await newcomer.post('/api/member-invites/accept', { token: tokenOf(link) })).status).toBe(200);
  });

  it('owner revokes an open link; unknown and foreign invite ids are refused', async () => {
    const { owner, id } = await setup('revoke');
    const link = await invite(owner, id);
    expect((await owner.del(`/api/tournaments/${id}/member-invites/${link.id}`)).status).toBe(200);
    const preview = await anon().post<ErrorBody>('/api/member-invites/preview', { token: tokenOf(link) });
    expect([preview.status, preview.body.code]).toEqual([401, 'invite_revoked']);
    expect((await owner.get<MembersList>(`/api/tournaments/${id}/members`)).body.invites[0].state).toBe('revoked');
    expect((await owner.del(`/api/tournaments/${id}/member-invites/${crypto.randomUUID()}`)).status).toBe(404);
    // Another owner cannot touch it, even naming their own tournament.
    const b = await login(fixtures.B);
    expect((await b.del(`/api/tournaments/${id}/member-invites/${link.id}`)).status).toBe(403);
    expect((await b.del(`/api/tournaments/${fixtures.TB.id}/member-invites/${link.id}`)).status).toBe(404);
  });

  it('rejects malformed and unknown tokens with invite_invalid', async () => {
    const garbage = await anon().post<ErrorBody>('/api/member-invites/preview', { token: 'not-a-token' });
    expect([garbage.status, garbage.body.code]).toEqual([401, 'invite_invalid']);
    const u = await signUp('unknown');
    const unknown = await u.post<ErrorBody>('/api/member-invites/accept', { token: 'B'.repeat(43) });
    expect([unknown.status, unknown.body.code]).toEqual([401, 'invite_invalid']);
  });

  it('captain accounts cannot accept, signed out cannot accept (row 28)', async () => {
    const { owner, id } = await setup('captainjoin');
    const link = await invite(owner, id);
    const ca = await captain(fixtures.captainA.inviteToken);
    const r = await ca.post<ErrorBody>('/api/member-invites/accept', { token: tokenOf(link) });
    expect([r.status, r.body.code]).toEqual([403, 'captain_account']);
    expect((await anon().post('/api/member-invites/accept', { token: tokenOf(link) })).status).toBe(401);
    // The link is still usable.
    expect((await anon().post('/api/member-invites/preview', { token: tokenOf(link) })).status).toBe(200);
  });

  it("other organisers cannot read or invite into someone else's tournament (row 26)", async () => {
    const a = await login(fixtures.A);
    expect((await a.get(`/api/tournaments/${fixtures.TB.id}/members`)).status).toBe(403);
    expect((await a.post(`/api/tournaments/${fixtures.TB.id}/member-invites`, {})).status).toBe(403);
    const a2 = await login(fixtures.A2);
    expect((await a2.post(`/api/tournaments/${fixtures.TA.id}/member-invites`, {})).status).toBe(403);
    // The co-admin may read the members of TA, without invites.
    const list = await a2.get<MembersList>(`/api/tournaments/${fixtures.TA.id}/members`);
    expect(list.status).toBe(200);
    expect(list.body.members.map(m => m.user_id)).toEqual([fixtures.A.userId, fixtures.A2.userId]);
    expect(list.body.invites).toEqual([]);
  });
});

describe('leaving and removing', () => {
  it('owner removes a co-admin; the open session loses access at once (row 31)', async () => {
    const { owner, id } = await setup('remove');
    const helper = await signUp('removed');
    expect((await helper.post('/api/member-invites/accept', { token: tokenOf(await invite(owner, id)) })).status).toBe(200);
    expect((await helper.get(`/api/tournaments/${id}/members`)).status).toBe(200);
    expect((await owner.del(`/api/tournaments/${id}/members/${helper.userId}`)).status).toBe(200);
    expect((await helper.get(`/api/tournaments/${id}/members`)).status).toBe(403);
    expect((await owner.del(`/api/tournaments/${id}/members/${helper.userId}`)).status).toBe(404);
  });

  it('a co-admin can leave but not remove others; the owner cannot leave', async () => {
    const { owner, id } = await setup('leave');
    const one = await signUp('one');
    const two = await signUp('two');
    for (const who of [one, two]) {
      expect((await who.post('/api/member-invites/accept', { token: tokenOf(await invite(owner, id)) })).status).toBe(200);
    }
    expect((await one.del(`/api/tournaments/${id}/members/${two.userId}`)).status).toBe(403);
    expect((await one.del(`/api/tournaments/${id}/members/${owner.userId}`)).status).toBe(403);
    const stay = await owner.del<ErrorBody>(`/api/tournaments/${id}/members/${owner.userId}`);
    expect([stay.status, stay.body.code]).toEqual([400, 'owner_cannot_leave']);
    expect((await one.del(`/api/tournaments/${id}/members/${one.userId}`)).status).toBe(200);
    expect((await one.get<SessionPayload>('/api/auth/me')).body.memberships).toEqual([]);
    const members = (await owner.get<MembersList>(`/api/tournaments/${id}/members`)).body.members;
    expect(members.map(m => m.user_id)).toEqual([owner.userId, two.userId]);
  });
});

describe('caps', () => {
  it('at most 5 open links and 5 co-admins per tournament', async () => {
    const { owner, id } = await setup('caps');
    const links: MemberInviteLink[] = [];
    for (let i = 0; i < 5; i++) links.push(await invite(owner, id));
    const sixth = await owner.post<ErrorBody>(`/api/tournaments/${id}/member-invites`, {});
    expect([sixth.status, sixth.body.code]).toEqual([403, 'quota_members']);

    const joiners = await Promise.all(Array.from({ length: 6 }, (_, i) => signUp(`cap${i}`)));
    for (let i = 0; i < 4; i++) {
      expect((await joiners[i].post('/api/member-invites/accept', { token: tokenOf(links[i]) })).status).toBe(200);
    }
    const spare = await invite(owner, id); // 2 open links now
    expect((await joiners[4].post('/api/member-invites/accept', { token: tokenOf(links[4]) })).status).toBe(200);
    // 5 co-admins: no new links, and an older open link cannot add a sixth.
    const full = await owner.post<ErrorBody>(`/api/tournaments/${id}/member-invites`, {});
    expect([full.status, full.body.code]).toEqual([403, 'quota_members']);
    const late = await joiners[5].post<ErrorBody>('/api/member-invites/accept', { token: tokenOf(spare) });
    expect([late.status, late.body.code]).toEqual([403, 'quota_members']);
    expect((await owner.get<MembersList>(`/api/tournaments/${id}/members`)).body.members).toHaveLength(6);
  });
});
