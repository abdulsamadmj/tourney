/**
 * Captains are players, and only players (migration 0021, docs/design/CAPTAIN_AS_PLAYER.md), in the
 * browser, on the suite's database: production-shaped before 0005, migrated to 0020, given what the
 * 0019 / 0020 code added in production (a squad player with a phone and a player sign-in link, a
 * captain's account number; e2e/lib/db.ts prod0020Sql), then migrated by 0021 (e2e/run.ts).
 *
 * The links used here were all made before 0021. A captain's link signs them in as the captain of
 * their team (the flag on their player, who 0021 put on the squad), their squad page lists their
 * squad with its phones (WhatsApp) and nobody else's; the player link of the squad player still
 * opens their player page. Bidding with these links is covered by regression.e2e.ts (live auction).
 * Read-only: nothing here changes the auction state the regression spec relies on.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { type Browser, type Context, ErrorLog, type Page, launch, pageFetch, waitFor } from '../lib/browser.ts';
import { e2eContext } from '../lib/env.ts';

const ctx = e2eContext();
const WEB = ctx.web;
const SLUG = ctx.prod.slug;
const T = (sub = '') => `/t/${SLUG}${sub}`;
const errors = new ErrorLog();

let browser: Browser;
const contexts: Context[] = [];
async function newPage(tag: string): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  contexts.push(context);
  return errors.watch(await context.newPage(), tag);
}

type Me = {
  profile: { id: string; role: string; display_name: string; tournament_id: string | null } | null;
  captainTeam: { id: string; name: string } | null;
  player?: { player_id: string; full_name: string; team_id: string | null } | null;
};
type PlayerRow = { id: string; full_name: string; is_captain: boolean; user_id: string | null; phone?: string | null };
type TeamRow = { id: string; name: string; captain_player_id?: string | null; captain_user_id?: string | null };

before(async () => {
  browser = await launch();
});
after(async () => {
  for (const c of contexts) await c.close().catch(() => undefined);
  await browser?.close();
});

describe('links made before 0021', () => {
  after(() => assert.deepEqual(errors.errors, [], 'no page errors'));

  it("a captain's old link signs them in as the captain of their team: their player, the flag, their squad's phones", async () => {
    const [first, second] = ctx.prod.captains;
    const page = await newPage('captain 1');
    await page.goto(`${WEB}/invite#${first.token}`);
    await page.waitForURL(new RegExp(`${T('/captain/squad')}$`), { timeout: 20_000 });

    const me = (await pageFetch<Me>(page, 'GET', '/api/auth/me')).body;
    assert.equal(me.profile?.role, 'captain');
    assert.equal(me.profile?.display_name, first.name, "the captain's name is their player's");
    assert.equal(me.captainTeam?.name, first.team);
    assert.equal(me.player?.full_name, first.name);
    assert.equal(me.player?.team_id, me.captainTeam?.id);

    // The squad page: the captain and the squad player 0019 knew; WhatsApp for the squad player's number.
    const card = page.getByTestId('squad-player-card').filter({ hasText: ctx.prod.squadMate.name });
    await card.first().waitFor({ timeout: 20_000 });
    await page.getByTestId('squad-player-card').filter({ hasText: first.name }).first().waitFor();
    const wa = page.locator(`a[href*="wa.me/${ctx.prod.squadMate.phone.slice(1)}"]`);
    await waitFor('WhatsApp link to the squad player', async () => (await wa.count()) > 0);

    // The data behind it: own squad's phones only; the flag says who captains.
    const tid = me.profile!.tournament_id!;
    const players = (await pageFetch<PlayerRow[]>(page, 'GET', `/api/tournaments/${tid}/players`)).body;
    const mate = players.find(p => p.full_name === ctx.prod.squadMate.name)!;
    assert.equal(mate.phone, ctx.prod.squadMate.phone);
    const captainTwo = players.find(p => p.full_name === second.name)!;
    assert.ok(!('phone' in captainTwo), "another team's captain: no phone");
    assert.deepEqual(
      players.filter(p => p.is_captain).map(p => p.full_name).sort(),
      ctx.prod.captains.map(c => c.name).sort(),
      'both Sim captains are players with the flag',
    );
    const teams = (await pageFetch<TeamRow[]>(page, 'GET', `/api/tournaments/${tid}/teams`)).body;
    const own = teams.find(t => t.name === first.team)!;
    assert.equal(own.captain_user_id, me.profile!.id);
    assert.equal(own.captain_player_id, players.find(p => p.full_name === first.name)!.id);
  });

  it("the other captain's old link: their own team, and no phone of the first team", async () => {
    const [, second] = ctx.prod.captains;
    const page = await newPage('captain 2');
    await page.goto(`${WEB}/invite#${second.token}`);
    await page.waitForURL(new RegExp(`${T('/captain/squad')}$`), { timeout: 20_000 });
    const me = (await pageFetch<Me>(page, 'GET', '/api/auth/me')).body;
    assert.equal(me.captainTeam?.name, second.team);
    const players = (await pageFetch<PlayerRow[]>(page, 'GET', `/api/tournaments/${me.profile!.tournament_id}/players`)).body;
    assert.ok(!('phone' in players.find(p => p.full_name === ctx.prod.squadMate.name)!));
    await page.getByTestId('squad-player-card').filter({ hasText: second.name }).first().waitFor({ timeout: 20_000 });
    assert.equal(await page.locator(`a[href*="${ctx.prod.squadMate.phone.slice(1)}"]`).count(), 0);
  });

  it("the squad player's link (a 0019 player login, now their players.user_id) opens their player page", async () => {
    const page = await newPage('squad player');
    await page.goto(`${WEB}/invite#${ctx.prod.squadMate.token}`);
    await page.waitForURL(new RegExp(`${T('/me')}$`), { timeout: 20_000 });
    await page.getByTestId('player-home').waitFor({ timeout: 20_000 });
    const me = (await pageFetch<Me>(page, 'GET', '/api/auth/me')).body;
    assert.equal(me.profile, null, 'a player has no profile');
    assert.equal(me.player?.full_name, ctx.prod.squadMate.name);
    // A player is no captain: the captain pages and the admin lists refuse them.
    const r = await pageFetch(page, 'GET', `/api/admin/captains?tournament_id=${encodeURIComponent((await pageFetch<{ tournament: { id: string } }>(page, 'GET', `/api/tournament?slug=${SLUG}`)).body.tournament.id)}`);
    assert.ok([401, 403, 404].includes(r.status), `admin list: ${r.status}`);
  });
});
