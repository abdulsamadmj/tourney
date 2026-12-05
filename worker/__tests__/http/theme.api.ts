/**
 * The tournament's stage theme (src/lib/tournament/theme.ts): set by the owner, co-admins or a
 * platform admin through PATCH /api/tournaments/:id/settings, stored in
 * tournament_settings.extra_settings.theme, served to every viewer in the tournament bundle and
 * pushed live to open screens. Runs on tournaments created here (no live auction is started).
 */
import { describe, expect, it } from 'vitest';
import type { TournamentSettings } from '../../../src/types/database.types';
import type { MemberInviteLink, TournamentBundle } from '../../../src/types/tenancy';
import { type Client, addTeamWithCaptain, anon, createTournament, platformAdmin, signUp } from './harness';

type ErrorBody = { error: string; code: string };

const settingsPath = (id: string) => `/api/tournaments/${id}/settings`;
const themeOf = (s: TournamentSettings | undefined) => (s?.extra_settings as Record<string, unknown> | undefined)?.theme;

async function bundleTheme(c: Client, slug: string): Promise<unknown> {
  const r = await c.get<TournamentBundle>(`/api/tournament?slug=${slug}`);
  expect(r.status).toBe(200);
  return themeOf(r.body.settings);
}

async function coAdmin(owner: Client, tournamentId: string): Promise<Client> {
  const link = await owner.post<MemberInviteLink>(`/api/tournaments/${tournamentId}/member-invites`, {});
  expect(link.status).toBe(201);
  const helper = await signUp('theme-coadmin');
  const accepted = await helper.post('/api/member-invites/accept', { token: link.body.url.split('#')[1] ?? '' });
  expect(accepted.status).toBe(200);
  return helper;
}

describe('tournament stage theme', () => {
  it('the owner sets it; every viewer gets it in the tournament bundle', async () => {
    const owner = await signUp('theme-owner');
    const { tournament } = await createTournament(owner);
    const { captain } = await addTeamWithCaptain(owner, tournament.id);
    expect(await bundleTheme(anon(), tournament.slug)).toBeUndefined(); // none yet: clients use the default

    const r = await owner.patch<TournamentSettings>(settingsPath(tournament.id), { theme: 'solari' });
    expect(r.status).toBe(200);
    expect(themeOf(r.body)).toBe('solari');
    expect(r.body).not.toHaveProperty('theme');

    for (const viewer of [owner, captain, anon(), await signUp('theme-stranger')]) {
      expect(await bundleTheme(viewer, tournament.slug)).toBe('solari');
    }
  });

  it('co-admins and platform admins can change it; captains and other users get 403, signed out 401', async () => {
    const owner = await signUp('theme-owner');
    const { tournament } = await createTournament(owner);
    const { captain } = await addTeamWithCaptain(owner, tournament.id);
    await owner.patch(settingsPath(tournament.id), { theme: 'tinker' });

    const helper = await coAdmin(owner, tournament.id);
    expect((await helper.patch<TournamentSettings>(settingsPath(tournament.id), { theme: 'hammer' })).status).toBe(200);
    expect(await bundleTheme(anon(), tournament.slug)).toBe('hammer');

    const platform = await platformAdmin();
    expect((await platform.patch(settingsPath(tournament.id), { theme: 'pit-wall' })).status).toBe(200);
    expect(await bundleTheme(anon(), tournament.slug)).toBe('pit-wall');

    const asCaptain = await captain.patch<ErrorBody>(settingsPath(tournament.id), { theme: 'solari' });
    expect([asCaptain.status, asCaptain.body.code]).toEqual([403, 'forbidden']);
    const stranger = await signUp('theme-stranger');
    expect((await stranger.patch(settingsPath(tournament.id), { theme: 'solari' })).status).toBe(403);
    // An organiser of another tournament is still a stranger here.
    await createTournament(stranger);
    expect((await stranger.patch(settingsPath(tournament.id), { extra_settings: { theme: 'solari' } })).status).toBe(403);
    expect((await anon().patch(settingsPath(tournament.id), { theme: 'solari' })).status).toBe(401);

    expect(await bundleTheme(anon(), tournament.slug)).toBe('pit-wall');
  });

  it('only known theme ids are stored (400 otherwise)', async () => {
    const owner = await signUp('theme-owner');
    const { tournament } = await createTournament(owner);
    await owner.patch(settingsPath(tournament.id), { theme: 'kit-launch' });
    for (const body of [
      { theme: 'vapourwave' },
      { theme: 'baseline' }, // hidden fallback experience: not selectable
      { theme: 7 },
      { theme: '' },
      { extra_settings: { theme: 'nope' } },
      { extra_settings: ['solari'] },
      { extra_settings: 'theme=solari' },
      { theme: 'solari', bid_increment: 'ten' }, // a bad column fails the whole write
    ]) {
      const r = await owner.patch<ErrorBody>(settingsPath(tournament.id), body);
      expect([JSON.stringify(body), r.status, r.body.code]).toEqual([JSON.stringify(body), 400, 'bad_request']);
    }
    expect(await bundleTheme(owner, tournament.slug)).toBe('kit-launch');
  });

  it('other settings writes keep the theme; extra_settings merges; null resets to the default', async () => {
    const owner = await signUp('theme-owner');
    const { tournament } = await createTournament(owner);
    await owner.patch(settingsPath(tournament.id), { theme: 'matchday-press' });

    const r = await owner.patch<TournamentSettings>(settingsPath(tournament.id), { bid_increment: 20, timer_seconds: 30 });
    expect(r.status).toBe(200);
    expect([r.body.bid_increment, themeOf(r.body)]).toEqual([20, 'matchday-press']);

    const merged = await owner.patch<TournamentSettings>(settingsPath(tournament.id), { extra_settings: { note: 'x' } });
    expect(merged.body.extra_settings).toEqual({ theme: 'matchday-press', note: 'x' });

    const reset = await owner.patch<TournamentSettings>(settingsPath(tournament.id), { theme: null });
    expect(reset.body.extra_settings).toEqual({ note: 'x' });
    expect(await bundleTheme(anon(), tournament.slug)).toBeUndefined();

    const tooBig = await owner.patch<ErrorBody>(settingsPath(tournament.id), { extra_settings: { blob: 'x'.repeat(5000) } });
    expect(tooBig.status).toBe(400);
  });

  it('open screens get the new theme pushed live (auction snapshot after the settings change)', async () => {
    const owner = await signUp('theme-owner');
    const { tournament } = await createTournament(owner);
    const { captain } = await addTeamWithCaptain(owner, tournament.id);

    const ws = captain.ws(`/api/realtime/${tournament.id}?topics=auction`);
    const themes: unknown[] = [];
    ws.addEventListener('message', e => {
      try {
        const m = JSON.parse(String(e.data)) as { snapshot?: { settings?: TournamentSettings } };
        if (m.snapshot) themes.push(themeOf(m.snapshot.settings));
      } catch {
        // non-JSON frames
      }
    });
    await new Promise<void>((ok, fail) => {
      ws.addEventListener('open', () => ok(), { once: true });
      ws.addEventListener('error', () => fail(new Error('socket error')), { once: true });
    });
    try {
      expect((await owner.patch(settingsPath(tournament.id), { theme: 'home-colours' })).status).toBe(200);
      const end = Date.now() + 15_000;
      while (!themes.includes('home-colours') && Date.now() < end) await new Promise(r => setTimeout(r, 50));
      expect(themes).toContain('home-colours');
    } finally {
      ws.close();
    }
  });
});
