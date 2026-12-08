/**
 * Regression on the existing single tournament after the multi-tenant upgrade. The runner's D1 is
 * shaped like production before 0005 (Tourney Cup 2026, admin@tourney.app, Sim teams whose captains
 * hold pre-0005 invite links) and then migrated. Covers: legacy URLs, the old invite links, a live
 * auction (start, random draw, captain bids, sell, unsold), the "Last lot" card, all 8 themes,
 * and the narrator and SFX code paths.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { type Browser, type Context, ErrorLog, type Frame, type Page, captureFrames, hold, launch, pageFetch, pathOf, waitFor } from '../lib/browser.ts';
import { signIn } from '../lib/auth.ts';
import { e2eContext } from '../lib/env.ts';
import { captainBid, drawNext, latest, nameOf, ring, sell, startAuction } from '../lib/flows.ts';

const ctx = e2eContext();
const WEB = ctx.web;
const SLUG = ctx.prod.slug;
const T = (sub = '') => `/t/${SLUG}${sub}`;
const THEMES = ['deadline-day', 'hammer', 'home-colours', 'kit-launch', 'matchday-press', 'pit-wall', 'solari', 'tinker'];
const errors = new ErrorLog();
const surname = (n: string) => n.split(' ').pop()!.toUpperCase();

let browser: Browser;
const contexts: Context[] = [];
async function newPage(tag: string, viewport = { width: 1440, height: 900 }): Promise<Page> {
  const context = await browser.newContext({ viewport });
  contexts.push(context);
  return errors.watch(await context.newPage(), tag);
}

let admin: Page;
let adminFrames: Frame[];
const captains: { page: Page; frames: Frame[] }[] = [];
let sold: { id: string; name: string } | null = null;
let unsold: { id: string; name: string } | null = null;
let inRing: { id: string; name: string } | null = null;

before(async () => {
  browser = await launch();
});
after(async () => {
  for (const c of contexts) await c.close().catch(() => undefined);
  await browser?.close();
});

describe('legacy URLs and links', () => {
  it('signed out: old public paths redirect to the default tournament, keeping the query', async () => {
    const page = await newPage('anon');
    for (const [from, to] of [
      // The old big-screen URL: to the tournament dashboard (/live), query kept.
      ['/auction?theme=solari', `${T('/live')}?theme=solari`],
      [`${T('/auction')}?kiosk=1`, `${T('/live')}?kiosk=1`],
      ['/fixtures', T('/fixtures')],
      ['/standings', T('/standings')],
      ['/teams', T('/teams')],
    ]) {
      await page.goto(`${WEB}${from}`);
      await waitFor(`${from} -> ${to}`, () => {
        const u = new URL(page.url());
        return u.pathname + u.search === to;
      });
    }
    // An old admin link signed out goes to sign-in.
    await page.goto(`${WEB}/admin/teams`);
    await waitFor('/admin/teams -> /login', () => pathOf(page) === '/login');
    assert.equal((await pageFetch<{ tournament: { slug: string } }>(page, 'GET', '/api/tournament')).body.tournament.slug, SLUG);
  });

  it('the migrated admin owns the tournament; old admin links land in it', async () => {
    admin = await newPage('admin');
    adminFrames = captureFrames(admin);
    // Google is the only organiser sign-in: the admin's linked Google account (another address).
    assert.equal(await signIn(admin, WEB, ctx.google, ctx.prod.admin.google), '/dashboard');
    await admin.getByText(ctx.prod.tournamentName).first().waitFor();
    const me = (await pageFetch<{ memberships: { slug: string; role: string }[]; user: { is_platform_admin: boolean } }>(admin, 'GET', '/api/auth/me')).body;
    assert.deepEqual(me.memberships.map(m => [m.slug, m.role]), [[SLUG, 'owner']]);
    assert.equal(me.user.is_platform_admin, true);
    for (const [from, to] of [['/admin/teams', T('/admin/teams')], ['/admin', T('/admin')], ['/auction', T('/live')]]) {
      await admin.goto(`${WEB}${from}`);
      await waitFor(`${from} -> ${to}`, () => pathOf(admin) === to);
    }
    await admin.goto(`${WEB}/dashboard`);
    await admin.getByTestId('dashboard-page').waitFor();
    await admin.getByTestId('tournament-card').first().waitFor();
    assert.deepEqual(await admin.getByTestId('tournament-card').evaluateAll((els: Element[]) => els.map(e => e.getAttribute('data-slug'))), [SLUG]);
  });

  it('pre-migration captain invite links still sign in and land on their squad (no live auction yet)', async () => {
    for (const [i, c] of ctx.prod.captains.entries()) {
      const page = await newPage(`captain ${i + 1}`, { width: 390, height: 844 });
      const frames = captureFrames(page);
      await page.goto(`${WEB}/invite#${c.token}`);
      // A captain link opens the player list by default (the console while an auction is live).
      await page.waitForURL(new RegExp(`${T('/captain/squad')}$`), { timeout: 20_000 });
      // The old captain path redirects into the tournament too.
      await page.goto(`${WEB}/captain/auction`);
      await waitFor('/captain/auction -> /t/<slug>/captain/auction', () => pathOf(page) === T('/captain/auction'));
      captains.push({ page, frames });
    }
  });
});

describe('live auction on the existing tournament', () => {
  it('start, random draw, captain bids, hold-to-sell; then a draw marked unsold; then a third draw', async () => {
    await admin.goto(`${WEB}${T('/admin/auction')}`);
    await startAuction(admin);
    const pool = new Set(ctx.prod.players);

    const first = await drawNext(admin, adminFrames, null);
    assert.ok(pool.has(nameOf(adminFrames, first)), `random draw picks from the pool: ${nameOf(adminFrames, first)}`);
    const base = latest(adminFrames)?.auction?.bid_count ?? 0;
    await captainBid(captains[0].page, adminFrames, base + 1);
    await captainBid(captains[1].page, adminFrames, base + 2);
    await sell(admin, adminFrames, first);
    sold = { id: first, name: nameOf(adminFrames, first) };

    const second = await drawNext(admin, adminFrames, first);
    assert.notEqual(second, first);
    await hold(admin, ring(admin).getByRole('button', { name: /^Unsold/ }));
    await waitFor('second lot unsold', () => latest(adminFrames)?.auctionPlayers.some(p => p.player_id === second && p.status === 'unsold'));
    unsold = { id: second, name: nameOf(adminFrames, second) };

    const third = await drawNext(admin, adminFrames, second);
    assert.ok(![first, second].includes(third));
    inRing = { id: third, name: nameOf(adminFrames, third) };
    const upcoming = latest(adminFrames)!.auctionPlayers.filter(p => p.status === 'upcoming').length;
    assert.equal(upcoming, ctx.prod.players.length - 3);
  });

  it('mid-auction a captain opens their signed players: the player just won, its details, then all teams', async () => {
    // The second captain placed the last bid on the first lot, so their team bought it.
    const soldRow = latest(adminFrames)!.auctionPlayers.find(p => p.player_id === sold!.id)!;
    const winner = soldRow.winning_team_id!;
    const p = captains[1].page;
    const chip = p.getByTestId('squad-chip');
    await chip.waitFor();
    assert.equal(await p.getByTestId('signed-side').count(), 0, 'no side panel on a phone');
    await chip.click();
    const sheet = p.getByTestId('signed-sheet');
    await sheet.waitFor();
    // The live lot stays named on top of the sheet.
    await waitFor('the sheet names the lot in the ring', async () => ((await sheet.getByTestId('signed-sheet-lot').textContent()) ?? '').includes(inRing!.name));
    const row = sheet.getByTestId('signed-player').filter({ hasText: sold!.name });
    await row.waitFor();
    assert.match((await row.textContent()) ?? '', new RegExp(`${soldRow.final_price} tkn`));
    assert.match((await sheet.getByTestId('signed-summary').textContent()) ?? '', /\d+\/\d+\s*Squad/);
    assert.doesNotMatch((await sheet.textContent()) ?? '', /\bOVR\b|rating/i);
    await p.waitForTimeout(400);
    await p.screenshot({ path: `${ctx.out}/signed-sheet-phone.png` });

    // The row opens the player details dialog; Escape closes the dialog and keeps the sheet.
    await row.click();
    const dialog = p.getByRole('dialog', { name: sold!.name });
    await dialog.waitFor();
    assert.match((await dialog.getByTestId('player-details-joined').textContent()) ?? '', new RegExp(`Bought at auction for ${soldRow.final_price} TKN`));
    await dialog.getByTestId('player-details-contact').waitFor();
    await p.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    assert.equal(await sheet.isVisible(), true, 'the sheet stays open');

    // All teams: every team, the winner with the player; other teams' players open without a phone.
    await sheet.getByTestId('squad-tab-all').click();
    const teams = sheet.getByTestId('all-teams-team');
    await waitFor('every team listed', async () => (await teams.count()) === latest(adminFrames)!.teams.length);
    const winnerSection = sheet.locator(`[data-testid="all-teams-team"][data-team-id="${winner}"]`);
    await winnerSection.getByText(sold!.name).waitFor();
    assert.equal(await teams.first().getAttribute('data-team-id'), winner, 'own team first');
    const otherRow = sheet.locator(`[data-testid="all-teams-team"]:not([data-team-id="${winner}"]) [data-testid="signed-player"]`).first();
    if (await otherRow.count()) {
      await otherRow.click();
      const d = p.getByRole('dialog').filter({ has: p.getByTestId('player-details') });
      await d.waitFor();
      assert.equal(await d.getByTestId('player-details-contact').count(), 0, 'no contact block for another team');
      await p.keyboard.press('Escape');
      await d.waitFor({ state: 'detached' });
    }
    await p.screenshot({ path: `${ctx.out}/signed-all-teams-phone.png` });
    await sheet.getByTestId('signed-sheet-close').click();
    await sheet.waitFor({ state: 'detached' });
    // The bid button is back in reach.
    await p.getByRole('button', { name: /^Bid \d+ tokens$/ }).waitFor();

    // Screenshots: phone sheet and desktop side panel in three themes (a second tab of the same captain).
    const shot = errors.watch(await p.context().newPage(), 'captain signed shots');
    for (const theme of ['deadline-day', 'matchday-press', 'solari']) {
      await shot.setViewportSize({ width: 1440, height: 900 });
      await shot.goto(`${WEB}${T('/captain/auction')}?theme=${theme}&narrate=0&sfx=0`);
      const side = shot.getByTestId('signed-side');
      await side.getByTestId('signed-player').filter({ hasText: sold!.name }).waitFor();
      assert.equal(await shot.getByTestId('squad-chip').count(), 0, 'no chip next to the side panel');
      await shot.waitForTimeout(500);
      await shot.screenshot({ path: `${ctx.out}/signed-${theme}-desktop.png` });
      await side.getByTestId('squad-tab-all').click();
      await side.getByTestId('all-teams-team').first().waitFor();
      await shot.screenshot({ path: `${ctx.out}/signed-${theme}-desktop-all.png` });
      await side.getByTestId('squad-tab-mine').click();

      await shot.setViewportSize({ width: 390, height: 844 });
      await shot.getByTestId('squad-chip').click();
      const s = shot.getByTestId('signed-sheet');
      await s.getByTestId('signed-player').filter({ hasText: sold!.name }).waitFor();
      await shot.waitForTimeout(500);
      await shot.screenshot({ path: `${ctx.out}/signed-${theme}-phone.png` });
      await s.getByTestId('signed-sheet-close').click();
      await s.waitFor({ state: 'detached' });
      await shot.waitForTimeout(200);
      await shot.screenshot({ path: `${ctx.out}/signed-${theme}-phone-console.png` });
    }
    await shot.close();
  });
});

describe('captain link from the auction console', () => {
  it('the Teams table hands out a working captain link mid-auction without signing anyone out', async () => {
    const button = admin.getByTestId('team-captain-link').first();
    await button.click();
    const urlBox = admin.getByTestId('invite-url');
    await urlBox.waitFor();
    const url = await urlBox.inputValue();
    assert.match(url, /\/invite#[A-Za-z0-9_-]{43}$/);
    // Shortcuts are off behind the dialog: N must not draw the next player.
    const ringBefore = latest(adminFrames)?.auction?.current_player_id;
    await admin.keyboard.press('n');
    await admin.waitForTimeout(600);
    assert.equal(latest(adminFrames)?.auction?.current_player_id, ringBefore);
    await admin.keyboard.press('Escape');
    await admin.getByRole('dialog').waitFor({ state: 'detached' });

    const phone = await newPage('shared captain', { width: 390, height: 844 });
    await phone.goto(url);
    // The auction is live: the link opens the bidding console rather than the squad.
    await phone.waitForURL(new RegExp(`${T('/captain/auction')}$`), { timeout: 20_000 });
    // The captains already bidding are still signed in.
    for (const c of captains) {
      const me = (await pageFetch<{ user: { id: string } | null }>(c.page, 'GET', '/api/auth/me')).body;
      assert.ok(me.user, 'captain still signed in');
    }
  });
});

describe('big screen link from the auction console', () => {
  it('links to the tournament dashboard (/live), which opens without signing in', async () => {
    await admin.getByTestId('big-screen-button').click();
    const url = await admin.getByTestId('big-screen-url').inputValue();
    assert.equal(url, `${WEB}${T('/live')}`);
    await admin.keyboard.press('Escape');
    await admin.getByRole('dialog').waitFor({ state: 'detached' });

    const screen = await newPage('big screen', { width: 1920, height: 1080 });
    await screen.goto(url);
    await screen.locator('[data-screen="live-auction"]').waitFor();
    assert.equal(pathOf(screen), T('/live'));
  });
});

describe('captain links on the Teams page', () => {
  it('copy, WhatsApp with the link in the message, the link dialog, and adding a missing phone', async () => {
    const context = admin.context();
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: WEB });
    // WhatsApp is not opened for real: a stub page records where the button sent us.
    await context.route('https://wa.me/**', (route: any) => route.fulfill({ status: 200, contentType: 'text/html', body: '<title>wa stub</title>' }));
    const page = errors.watch(await context.newPage(), 'admin teams');
    await page.setViewportSize({ width: 1440, height: 900 });

    await page.goto(`${WEB}${T('/admin/teams')}`);
    // The first captain gets a WhatsApp number (profiles.phone, admin-only); the second has none.
    const tournamentId = (await pageFetch<{ tournament: { id: string; name: string } }>(page, 'GET', `/api/tournament?slug=${SLUG}`)).body.tournament.id;
    const list = (await pageFetch<{ id: string; team_name: string | null; phone: string | null }[]>(page, 'GET', `/api/admin/captains?tournament_id=${tournamentId}`)).body;
    const withTeam = list.filter(c => c.team_name).sort((a, b) => a.team_name!.localeCompare(b.team_name!));
    assert.ok(withTeam.length >= 2, 'two captained teams');
    const [first, second] = withTeam;
    const set = await pageFetch<{ phone: string }>(page, 'PATCH', `/api/admin/captains/${first.id}`, { phone: '98765 43210' });
    assert.equal(set.body.phone, '+919876543210');
    await pageFetch(page, 'PATCH', `/api/admin/captains/${second.id}`, { phone: null });

    await page.reload();
    const row = (team: string) => page.locator(`[data-team="${team}"]`);
    await row(first.team_name!).getByTestId('teams-captain-link').waitFor();
    // No phone: WhatsApp still works (share sheet, the organiser picks the captain) and says where to add one.
    const noPhone = row(second.team_name!).getByTestId('captain-whatsapp');
    assert.equal(await noPhone.isDisabled(), false);
    assert.equal(await noPhone.getAttribute('data-has-phone'), null);
    assert.match((await noPhone.getAttribute('title')) ?? '', /add the captain's phone on the captains page/i);
    const shared = context.waitForEvent('page');
    await noPhone.click();
    const sheet = await shared;
    await sheet.waitForURL(/^https:\/\/wa\.me\//);
    const ws = new URL(sheet.url());
    assert.equal(ws.origin + ws.pathname, 'https://wa.me/');
    assert.match(ws.searchParams.get('text') ?? '', /\/invite#[A-Za-z0-9_-]{43}/);
    await sheet.close();
    await page.screenshot({ path: `${ctx.out}/teams-captain-actions.png` });

    // One-click copy makes (once) and copies a shared link.
    await row(first.team_name!).getByTestId('teams-copy-link').click();
    await page.getByText('Link copied').first().waitFor();
    const copied: string = await page.evaluate(() => navigator.clipboard.readText());
    assert.match(copied, /\/invite#[A-Za-z0-9_-]{43}$/);

    // WhatsApp opens the captain's chat with the same link typed into the message.
    const opened = context.waitForEvent('page');
    await row(first.team_name!).getByTestId('captain-whatsapp').click();
    const chat = await opened;
    await chat.waitForURL(/^https:\/\/wa\.me\//);
    const wa = new URL(chat.url());
    assert.equal(wa.origin + wa.pathname, 'https://wa.me/919876543210');
    const text = wa.searchParams.get('text') ?? '';
    assert.ok(text.includes(copied), 'the message carries the copied link');
    assert.match(text, new RegExp(`^Hi .+, here is your captain link for ${ctx.prod.tournamentName}`));
    await chat.close();

    // The dialog shows the same link with Copy, the QR code and WhatsApp.
    await row(first.team_name!).getByTestId('teams-captain-link').click();
    const dialog = page.getByRole('dialog');
    assert.equal(await dialog.getByTestId('invite-url').inputValue(), copied);
    await dialog.getByTestId('captain-whatsapp').waitFor();
    await page.screenshot({ path: `${ctx.out}/teams-captain-dialog.png` });
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });

    // No phone yet: the dialog offers the field; once saved, WhatsApp is there.
    await row(second.team_name!).getByTestId('teams-captain-link').click();
    await dialog.getByTestId('invite-url').waitFor();
    await dialog.getByTestId('captain-phone-input').fill('+44 7700 900123');
    await page.screenshot({ path: `${ctx.out}/teams-captain-dialog-no-phone.png` });
    await dialog.getByTestId('captain-phone-save').click();
    await dialog.getByTestId('captain-whatsapp').waitFor();
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    assert.equal(await row(second.team_name!).getByTestId('captain-whatsapp').isDisabled(), false);

    // The Captains page shows and edits the numbers.
    await page.goto(`${WEB}${T('/admin/captains')}`);
    await page.getByTestId('captains-table').waitFor();
    await page.getByText('+91 98765 43210').first().waitFor();
    await page.getByText('+447700900123').first().waitFor();
    await page.screenshot({ path: `${ctx.out}/captains-phones.png` });
    await page.close();
  });
});

describe('stage themes, "Last lot", narrator and SFX', () => {
  it('all 8 themes render the stage with the player in the ring and the "Last lot" card', async () => {
    const page = await newPage('themes', { width: 1600, height: 900 });
    for (const theme of THEMES) {
      await page.goto(`${WEB}${T('/live')}?theme=${theme}&narrate=0&sfx=0`);
      await page.locator('[data-screen="live-auction"]').waitFor();
      const text: string = await waitFor(
        `${theme}: stage shows ${inRing!.name} and the last lot`,
        async () => {
          // Text plus aria-labels: the Solari split-flap rows are role="img" with the text as a label.
          const t: string = await page.evaluate(() => {
            const root = document.querySelector('[data-screen="live-auction"]') as HTMLElement;
            const labels = [...root.querySelectorAll('[aria-label]')].map(e => e.getAttribute('aria-label'));
            return `${root.innerText}\n${labels.join('\n')}`.toUpperCase();
          });
          return t.includes(surname(inRing!.name)) && /LAST LOT/.test(t) ? t : '';
        },
        20_000,
      );
      // The last finished lot is the unsold one (the sale came before it).
      assert.ok(text.includes(surname(unsold!.name)), `${theme}: last lot is ${unsold!.name}`);
      const scroll = await page.evaluate(() => document.documentElement.scrollHeight > document.documentElement.clientHeight + 1);
      assert.equal(scroll, false, `${theme}: the stage does not scroll`);
      await page.screenshot({ path: `${ctx.out}/theme-${theme}.png` });
    }
  });

  it('narrator and SFX react to a bid and a sale, and their toggles switch them off', async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    contexts.push(context);
    await context.addInitScript(() => {
      // Browser voice only (no 80 MB neural model download in a test), narrator on for the screen.
      localStorage.setItem('tinker_announcer', JSON.stringify({ screen: true, neural: false }));
      const w = window as unknown as { __sfxStarts: number };
      w.__sfxStarts = 0;
      const orig = AudioScheduledSourceNode.prototype.start;
      AudioScheduledSourceNode.prototype.start = function (...args: Parameters<typeof orig>) {
        w.__sfxStarts++;
        return orig.apply(this, args);
      };
    });
    const page = errors.watch(await context.newPage(), 'narrator');
    const frames = captureFrames(page);
    await page.goto(`${WEB}${T('/live')}?theme=deadline-day&narrlog=1`);
    await page.locator('[data-screen="live-auction"]').waitFor();
    // Chrome speaks and plays only after a user gesture on the page.
    await page.mouse.click(640, 360);
    await page.waitForTimeout(500);

    const log = () => page.evaluate(() => ((window as unknown as { __tinkerNarration?: { text: string; dropped?: string }[] }).__tinkerNarration ?? []).map(l => l.text));
    const sfx = () => page.evaluate(() => (window as unknown as { __sfxStarts: number }).__sfxStarts);
    const lines0 = (await log()).length;
    const sfx0 = await sfx();

    const base = latest(adminFrames)?.auction?.bid_count ?? 0;
    await captainBid(captains[0].page, adminFrames, base + 1);
    await waitFor('the stage got the bid', () => (latest(frames)?.auction?.bid_count ?? 0) >= base + 1);
    await waitFor('a narration line for the bid', async () => (await log()).length > lines0, 10_000);
    await waitFor('a sound effect for the bid', async () => (await sfx()) > sfx0, 10_000);

    await sell(admin, adminFrames, inRing!.id);
    await waitFor('a "Sold!" narration line', async () => (await log()).slice(lines0).some((t: string) => /\bsold\b/i.test(t)), 15_000);

    // Toggles: the chrome appears on pointer activity.
    await page.mouse.move(600, 300);
    await page.mouse.move(620, 320);
    const sound = page.locator('[data-sound-toggle] button[aria-pressed]').first();
    const narrator = page.locator('[data-narrator-toggle] button[aria-pressed]').first();
    assert.equal(await sound.getAttribute('aria-pressed'), 'true');
    assert.equal(await narrator.getAttribute('aria-pressed'), 'true');
    await sound.click();
    await page.mouse.move(630, 330);
    await narrator.click();
    await waitFor('both toggles off', async () => (await sound.getAttribute('aria-pressed')) === 'false' && (await narrator.getAttribute('aria-pressed')) === 'false');
    const prefs = await page.evaluate(() => ({ sfx: localStorage.getItem('tinker_sfx'), narr: localStorage.getItem('tinker_announcer') }));
    assert.equal(JSON.parse(prefs.sfx!).on, false);
    assert.equal(JSON.parse(prefs.narr!).screen, false);
  });

  it('no unexpected page errors', () => {
    assert.deepEqual(errors.errors, []);
  });
});

describe('automation and the unsold-player randomiser', () => {
  let screen: Page;

  it('auto draw puts the next player in the ring on its own; toggles show their state', async () => {
    await admin.goto(`${WEB}${T('/admin/auction')}`);
    const autoDraw = admin.getByTestId('toggle-auto_draw');
    const autoSell = admin.getByTestId('toggle-auto_sell');
    await autoDraw.waitFor();
    assert.equal(await autoDraw.getAttribute('aria-pressed'), 'false');
    assert.equal(latest(adminFrames)?.auction?.current_player_id ?? null, null, 'ring empty after the sale');
    await autoDraw.click();
    await waitFor('auto draw on', async () => (await autoDraw.getAttribute('aria-pressed')) === 'true');
    await admin.getByTestId('auto-next').waitFor();
    const drawn: string = await waitFor('the room drew a player by itself', () => latest(adminFrames)?.auction?.current_player_id ?? null, 15_000);
    await autoDraw.click();
    await waitFor('auto draw off', async () => (await autoDraw.getAttribute('aria-pressed')) === 'false');
    await autoSell.click();
    await waitFor('auto sell on', async () => (await autoSell.getAttribute('aria-pressed')) === 'true');
    await admin.screenshot({ path: `${ctx.out}/console-automation.png` });
    await autoSell.click();
    await waitFor('auto sell off', async () => (await autoSell.getAttribute('aria-pressed')) === 'false');
    await hold(admin, ring(admin).getByRole('button', { name: /^Unsold/ }));
    await waitFor('drawn player unsold', () => latest(adminFrames)?.auctionPlayers.some(p => p.player_id === drawn && p.status === 'unsold'));
  });

  it('the admin removes an upcoming player from the auction', async () => {
    const before = latest(adminFrames)!.auctionPlayers.filter(p => p.status === 'upcoming');
    assert.ok(before.length >= 1, 'an upcoming player to remove');
    const row = admin.getByTestId('remove-player').first();
    await row.click();
    await admin.getByTestId('remove-player-confirm').click();
    await waitFor('one player fewer in the pool', () => latest(adminFrames)!.auctionPlayers.filter(p => p.status === 'upcoming').length === before.length - 1);
  });

  it('randomiser round: the captain on turn opens a pack; big screen and phone play it; admin opens on behalf, ends', async () => {
    screen = await newPage('big screen rounds', { width: 1920, height: 1080 });
    await screen.goto(`${WEB}${T('/live')}?theme=deadline-day&narrate=0&sfx=0`);
    await screen.locator('[data-screen="live-auction"]').waitFor();

    const unsoldIds = latest(adminFrames)!.auctionPlayers.filter(p => p.status === 'unsold').map(p => p.player_id);
    assert.ok(unsoldIds.length >= 2, `at least two unsold players (${unsoldIds.length})`);
    await admin.getByTestId('start-round').click();
    await admin.getByTestId('start-round-confirm').click();
    await waitFor('randomiser phase', () => latest(adminFrames)?.auction?.phase === 'randomiser');
    await screen.locator('[data-randomiser-board]').waitFor({ timeout: 15_000 });
    await admin.screenshot({ path: `${ctx.out}/rounds-console.png` });

    // The captain whose team is on turn has an enabled OPEN PACK button.
    let opener: Page | null = null;
    await waitFor('a captain with OPEN PACK enabled', async () => {
      for (const c of captains) {
        const btn = c.page.getByTestId('open-pack');
        if ((await btn.count()) && (await btn.isEnabled())) {
          opener = c.page;
          return true;
        }
      }
      return false;
    }, 15_000);
    await (opener as unknown as Page).getByTestId('open-pack').click();
    await waitFor('first pick', () => (latest(adminFrames)?.auction?.phase_state?.picks?.length ?? 0) >= 1, 15_000);
    assert.equal(latest(adminFrames)!.auction!.phase_state!.picks![0].by, 'captain');
    await (opener as unknown as Page).locator('[data-pack-opening]').waitFor({ timeout: 10_000 });
    await screen.locator('[data-pack-opening]').waitFor({ timeout: 10_000 });
    await screen.waitForTimeout(2600);
    await screen.screenshot({ path: `${ctx.out}/rounds-pack-screen.png` });
    await (opener as unknown as Page).screenshot({ path: `${ctx.out}/rounds-pack-phone.png` });

    // Admin opens the next pack on the team's behalf, until the round is done.
    await screen.waitForTimeout(4000);
    for (let i = 0; i < 6 && !latest(adminFrames)?.auction?.phase_state?.done; i++) {
      const n = latest(adminFrames)!.auction!.phase_state!.picks!.length;
      await admin.getByTestId('round-open-for').click();
      await waitFor(`pick ${n + 1}`, () => (latest(adminFrames)?.auction?.phase_state?.picks?.length ?? 0) > n || !!latest(adminFrames)?.auction?.phase_state?.done, 15_000);
    }
    const rows = latest(adminFrames)!.auctionPlayers;
    assert.ok(unsoldIds.every(id => rows.some(p => p.player_id === id && p.status === 'sold' && p.allocation === 'random')), 'every unsold player placed');
    await hold(admin, admin.getByTestId('round-end'), 1200);
    await waitFor('back to the auction', () => latest(adminFrames)?.auction?.phase === 'auction');
  });

  it('squad reveal: big screen and captain phones show it; admin steps through and ends; back to the auction', async () => {
    await admin.getByTestId('start-reveal').click();
    await admin.getByTestId('start-reveal-confirm').click();
    await waitFor('squad reveal phase', () => latest(adminFrames)?.auction?.phase === 'squad_reveal');
    await screen.locator('[data-squad-reveal]').waitFor({ timeout: 15_000 });
    await captains[0].page.locator('[data-squad-reveal]').waitFor({ timeout: 15_000 });
    await screen.waitForTimeout(9000);
    await screen.screenshot({ path: `${ctx.out}/reveal-screen.png` });
    await captains[0].page.screenshot({ path: `${ctx.out}/reveal-phone.png` });
    await admin.getByTestId('reveal-next').click();
    await waitFor('second team', () => latest(adminFrames)?.auction?.phase_state?.index === 1);
    await hold(admin, admin.getByTestId('reveal-end'), 1200);
    await waitFor('done', () => latest(adminFrames)?.auction?.phase === 'done');
    await screen.locator('[data-squads-board]').waitFor({ timeout: 15_000 });
    await screen.screenshot({ path: `${ctx.out}/squads-board.png` });

    // Done: the captain console lists the final squad; a row opens the player details dialog.
    const withSquad = await waitFor('a captain console with a final squad', async () => {
      for (const c of captains) if (await c.page.getByTestId('final-squad-player').count()) return c.page;
      return null;
    }, 15_000);
    // A bought / drawn player: not the captain (on the squad too: a captain is a player, 0021) nor
    // the squad player registered before the auction (lib/db.ts prod0020Sql).
    const captainNames = new Set([...ctx.prod.captains.map(c => c.name), ctx.prod.squadMate.name]);
    const rows = withSquad.getByTestId('final-squad-player');
    let pick = 0;
    for (let i = 0; i < (await rows.count()); i++) {
      if (!captainNames.has(((await rows.nth(i).locator('p').first().textContent()) ?? '').trim())) {
        pick = i;
        break;
      }
    }
    const row = rows.nth(pick);
    assert.equal(await row.getAttribute('aria-haspopup'), 'dialog');
    const rowName = ((await row.locator('p').first().textContent()) ?? '').trim();
    await row.click();
    const dialog = withSquad.getByRole('dialog');
    await dialog.waitFor();
    assert.equal(((await dialog.locator('h2').textContent()) ?? '').trim(), rowName);
    assert.match((await dialog.getByTestId('player-details-joined').textContent()) ?? '', /Randomiser pick \(free\)|Bought at auction for \d+ TKN/);
    assert.doesNotMatch((await dialog.textContent()) ?? '', /\bOVR\b|rating/i);
    await withSquad.waitForTimeout(400);
    await withSquad.screenshot({ path: `${ctx.out}/final-squad-dialog-phone.png` });
    await withSquad.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    assert.equal(await row.evaluate((el: Element) => el === document.activeElement), true, 'focus back on the row');

    // The final screen lists the squad already: its strip opens all teams only (no second squad list).
    await withSquad.getByTestId('teams-chip').click();
    const sheet = withSquad.getByTestId('signed-sheet');
    await sheet.getByTestId('all-teams-team').first().waitFor();
    assert.equal(await sheet.getByTestId('squad-tab-mine').count(), 0, 'no "My squad" tab on the final screen');
    await withSquad.waitForTimeout(400);
    await withSquad.screenshot({ path: `${ctx.out}/signed-final-all-teams-phone.png` });
    await sheet.getByTestId('signed-sheet-close').click();
    await sheet.waitFor({ state: 'detached' });

    // After the reveal the console opens on the Tournament tab (group draw next); the Squads tab
    // still holds "Back to the auction".
    await admin.getByTestId('tab-main').click();
    await admin.getByTestId('back-to-auction').click();
    await waitFor('live auction again', () => latest(adminFrames)?.auction?.phase === 'auction');
  });

  it('captain squad page: a card opens the player details (keyboard too); its WhatsApp button only opens the chat', async () => {
    // A captain whose squad has players after the rounds.
    let page: Page | null = null;
    for (const c of captains) {
      await c.page.goto(`${WEB}${T('/captain/squad')}`);
      await c.page.locator('h1').first().waitFor();
      await c.page.waitForTimeout(300);
      if (await c.page.getByTestId('squad-player-card').count()) {
        page = c.page;
        break;
      }
    }
    assert.ok(page, 'a captain with squad players');
    const p = page as Page;
    const card = p.getByTestId('squad-player-card').first();
    const playerId = (await card.getAttribute('data-player-card'))!;
    assert.equal(await card.getAttribute('aria-haspopup'), 'dialog');
    assert.equal(await card.getAttribute('role'), 'button');

    // The organiser adds the player's phone: this captain's own squad, so the card and the dialog get it.
    const set = await pageFetch<{ phone: string }>(admin, 'PATCH', `/api/players/${playerId}`, { phone: '98765 00000' });
    assert.equal(set.status, 200);
    await p.context().route('https://wa.me/**', (route: any) => route.fulfill({ status: 200, contentType: 'text/html', body: '<title>wa stub</title>' }));
    await p.reload();
    await card.waitFor();
    const cardBox = p.locator(`[data-player-card="${playerId}"]`).locator('..');
    const cardWa = cardBox.getByTestId('whatsapp-link');
    await cardWa.waitFor();

    // The card's WhatsApp button opens the chat and not the dialog.
    const opened = p.context().waitForEvent('page');
    await cardWa.click();
    const chat = await opened;
    await chat.waitForURL(/^https:\/\/wa\.me\//);
    await chat.close();
    assert.equal(await p.getByRole('dialog').count(), 0, 'WhatsApp did not open the dialog');

    // Keyboard: focus the card, Enter opens; Escape closes and focus returns to the card.
    await card.focus();
    await p.keyboard.press('Enter');
    const dialog = p.getByRole('dialog');
    await dialog.waitFor();
    assert.match((await dialog.getByTestId('player-details-whatsapp').getAttribute('href')) ?? '', /^https:\/\/wa\.me\/\d+$/);
    assert.match((await dialog.getByTestId('player-details-call').getAttribute('href')) ?? '', /^tel:\+\d+$/);
    assert.doesNotMatch((await dialog.textContent()) ?? '', /\bOVR\b|rating/i);
    await p.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    assert.equal(await card.evaluate((el: Element) => el === document.activeElement), true, 'focus back on the card');

    // Space opens it too; × closes. A click opens it; a backdrop tap closes.
    await card.focus();
    await p.keyboard.press(' ');
    await dialog.waitFor();
    await dialog.getByTestId('player-details-close').click();
    await dialog.waitFor({ state: 'detached' });
    await card.click();
    await dialog.waitFor();
    await p.getByTestId('player-details-backdrop').click({ position: { x: 10, y: 10 } });
    await dialog.waitFor({ state: 'detached' });

    // Screenshots: phone and desktop in three themes (the ?theme= tab preview).
    for (const theme of ['deadline-day', 'matchday-press', 'solari']) {
      for (const [label, viewport] of [['phone', { width: 390, height: 844 }], ['desktop', { width: 1440, height: 900 }]] as const) {
        await p.setViewportSize(viewport);
        await p.goto(`${WEB}${T('/captain/squad')}?theme=${theme}`);
        const c = p.locator(`[data-player-card="${playerId}"]`);
        await c.waitFor();
        await c.click();
        await dialog.waitFor();
        await dialog.getByTestId('player-details-whatsapp').waitFor();
        await p.waitForTimeout(500);
        await p.screenshot({ path: `${ctx.out}/captain-dialog-${theme}-${label}.png` });
        await p.keyboard.press('Escape');
        await dialog.waitFor({ state: 'detached' });
      }
    }
    await p.setViewportSize({ width: 390, height: 844 });
  });

  it('no unexpected page errors (automation and randomiser)', () => {
    assert.deepEqual(errors.errors, []);
  });
});
