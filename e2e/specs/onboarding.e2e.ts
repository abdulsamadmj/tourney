/**
 * Multi-tenant scenario in the browser (docs/design/MULTI_TENANT.md section 8.3, part 2), against
 * `wrangler dev` with local D1 (Cloudflare build of the SPA):
 *
 *   two organisers sign up with Google -> create a tournament with the wizard -> import the sample teams and
 *   players CSVs -> create captain links -> captains open them -> both auctions run at the same
 *   time (start, random draw, bids from the captain consoles, hold-to-sell) with a spectator on
 *   each stage. Then isolation and security spot checks, and a co-admin who joins A's
 *   tournament through an invite and runs its auction.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { type Browser, type Context, ErrorLog, type Frame, type Page, captureFrames, launch, pageFetch, pathOf, waitFor } from '../lib/browser.ts';
import { signIn } from '../lib/auth.ts';
import { e2eContext } from '../lib/env.ts';
import {
  captainBid,
  createCaptainLink,
  createWithWizard,
  drawNext,
  importOnSetup,
  latest,
  nameOf,
  sampleFiles,
  sell,
  signUp,
  startAuction,
  taggedSamples,
  type Organiser,
} from '../lib/flows.ts';

const ctx = e2eContext();
const WEB = ctx.web;
const run = crypto.randomUUID().slice(0, 6);
const errors = new ErrorLog();
const timings: Record<string, number> = {};
async function timed<T>(label: string, fn: () => Promise<T>): Promise<T> {
  const t = Date.now();
  try {
    return await fn();
  } finally {
    timings[label] = Date.now() - t;
  }
}

interface Side {
  tag: 'Alpha' | 'Bravo';
  who: Organiser;
  slug: string;
  timer: number;
  ctx: Context;
  admin: Page;
  adminFrames: Frame[];
  tournamentId: string;
  links: { team: string; captain: string; url: string }[];
  captains: { page: Page; frames: Frame[]; team: string }[];
  spectator: Page;
  spectatorFrames: Frame[];
  sold: { playerId: string; name: string; price: number }[];
}

let browser: Browser;
const contexts: Context[] = [];
async function newPage(tag: string, viewport = { width: 1440, height: 900 }): Promise<{ context: Context; page: Page }> {
  const context = await browser.newContext({ viewport, acceptDownloads: true });
  contexts.push(context);
  const page = errors.watch(await context.newPage(), tag);
  return { context, page };
}

const sides: Record<'A' | 'B', Side> = {} as never;

before(async () => {
  browser = await launch();
});
after(async () => {
  for (const c of contexts) await c.close().catch(() => undefined);
  await browser?.close();
  console.log(`timings (ms): ${JSON.stringify(timings)}`);
});

describe('two organisers, two tournaments, at the same time', () => {
  it('both sign up and create a tournament with the wizard', async () => {
    const make = async (key: 'A' | 'B', tag: 'Alpha' | 'Bravo', timer: number): Promise<void> => {
      const who = { name: `${tag} Organiser`, email: `${tag.toLowerCase()}-${run}@e2e.example`, sub: `g-${tag.toLowerCase()}-${run}` };
      const slug = `${tag.toLowerCase()}-cup-${run}`;
      const { context, page } = await newPage(`${tag} admin`);
      const adminFrames = captureFrames(page);
      await timed(`${tag}: sign-up`, () => signUp(page, WEB, ctx.google, who));
      await timed(`${tag}: wizard`, () =>
        createWithWizard(page, WEB, { name: `${tag} Cup ${run}`, slug, date: '2027-03-14', rules: { timer, budget: 1000, minBid: 50, increment: 10 } }),
      );
      const me = await pageFetch<{ memberships: { tournament_id: string; slug: string; role: string }[] }>(page, 'GET', '/api/auth/me');
      const membership = me.body.memberships.find(t => t.slug === slug);
      assert.equal(membership?.role, 'owner');
      sides[key] = {
        tag, who, slug, timer, ctx: context, admin: page, adminFrames, tournamentId: membership!.tournament_id,
        links: [], captains: [], spectator: null, spectatorFrames: [], sold: [],
      } as unknown as Side;
    };
    await Promise.all([make('A', 'Alpha', 45), make('B', 'Bravo', 60)]);
    assert.notEqual(sides.A.tournamentId, sides.B.tournamentId);
  });

  it('both import the sample teams and players CSVs and create captain links', async () => {
    const files = { A: sampleFiles(), B: taggedSamples(ctx.out, 'Bravo') };
    await Promise.all(
      (['A', 'B'] as const).map(async key => {
        const s = sides[key];
        s.links = await timed(`${s.tag}: CSV imports`, () => importOnSetup(s.admin, files[key]));
        const team = key === 'A' ? 'Green Hornets' : 'Bravo Green Hornets';
        const url = await timed(`${s.tag}: captain link`, () => createCaptainLink(s.admin, WEB, s.slug, team, `${s.tag} Hornets Captain`));
        s.links.push({ team, captain: `${s.tag} Hornets Captain`, url });
        // Same captain emails in both files: the second import must not clash with the first.
        assert.equal(s.links.length, 4);
      }),
    );
  });

  it('captains open their invite links, land on their own squad, and open their auction console', async () => {
    await Promise.all(
      (['A', 'B'] as const).map(async key => {
        const s = sides[key];
        for (const [i, link] of s.links.entries()) {
          const { page } = await newPage(`${s.tag} captain ${i + 1}`, { width: 390, height: 844 });
          const frames = captureFrames(page);
          await timed(`${s.tag}: invite ${i + 1}`, async () => {
            await page.goto(link.url);
            // No auction is live yet: a captain link opens the player list.
            await page.waitForURL(new RegExp(`/t/${s.slug}/captain/squad$`), { timeout: 20_000 });
            await page.goto(`${WEB}/t/${s.slug}/captain/auction`);
            await page.waitForURL(new RegExp(`/t/${s.slug}/captain/auction$`), { timeout: 20_000 });
          });
          if (i < 2) s.captains.push({ page, frames, team: link.team });
          else await page.context().close();
        }
      }),
    );
  });

  it('both auctions run at the same time: start, random draw, bids, sell', async () => {
    // Spectators on both stages first, so they see everything.
    for (const key of ['A', 'B'] as const) {
      const s = sides[key];
      const { page } = await newPage(`${s.tag} spectator`, { width: 1280, height: 720 });
      s.spectatorFrames = captureFrames(page);
      s.spectator = page;
      await page.goto(`${WEB}/t/${s.slug}/auction?theme=deadline-day`);
      await page.locator('[data-screen="live-auction"]').waitFor();
    }
    await Promise.all(
      (['A', 'B'] as const).map(async key => {
        const s = sides[key];
        const page = s.admin;
        await page.goto(`${WEB}/t/${s.slug}/admin/auction`);
        await timed(`${s.tag}: start`, () => startAuction(page));
        let current: string | null = null;
        for (let lot = 0; lot < 2; lot++) {
          const playerId: string = await timed(`${s.tag}: draw ${lot + 1}`, () => drawNext(page, s.adminFrames, current));
          current = playerId;
          // The saved bid timer survives the nomination (WP7 fix in worker/auction/room.ts).
          const auction = await pageFetch<{ timer_seconds: number }>(page, 'GET', `/api/tournaments/${s.tournamentId}/auction`);
          assert.equal(auction.body.timer_seconds, s.timer);
          // Two captains raise each other: 3 bids on the first lot, 2 on the second.
          const bids = lot === 0 ? 3 : 2;
          const base = latest(s.adminFrames)?.auction?.bid_count ?? 0;
          await timed(`${s.tag}: ${bids} bids on lot ${lot + 1}`, async () => {
            for (let b = 0; b < bids; b++) {
              const cap = s.captains[b % 2];
              await captainBid(cap.page, s.adminFrames, base + b + 1);
            }
          });
          const { price } = await timed(`${s.tag}: sell lot ${lot + 1}`, () => sell(page, s.adminFrames, playerId));
          s.sold.push({ playerId, name: nameOf(s.adminFrames, playerId), price });
        }
      }),
    );
    for (const s of [sides.A, sides.B]) {
      assert.equal(s.sold.length, 2);
      assert.ok(s.sold.every(x => x.name.endsWith('-Bravo') === (s.tag === 'Bravo') && x.price >= 50), JSON.stringify(s.sold));
    }
  });

  it('spectators see their own sales only, and every socket carried only its own tournament', async () => {
    for (const s of [sides.A, sides.B]) {
      // The spectator's stage shows this tournament's sales ("Last lot" / sold ceremony)...
      const last = s.sold[s.sold.length - 1];
      await waitFor(`${s.tag} spectator snapshot with ${last.name} sold`, () =>
        latest(s.spectatorFrames)?.auctionPlayers.some(p => p.player_id === last.playerId && p.status === 'sold'),
      );
      // The stages show surnames ("RAMOS", "RAMOS-BRAVO"); the sold ceremony can hold the screen for a few seconds.
      const surname = (n: string) => n.split(' ').pop()!.toUpperCase();
      const text: string = await waitFor(
        `${s.tag} spectator stage names a sold player`,
        async () => {
          const t: string = (await s.spectator.locator('body').innerText()).toUpperCase();
          return s.sold.some(x => t.includes(surname(x.name))) ? t : '';
        },
        30_000,
      );
      await s.spectator.screenshot({ path: `${ctx.out}/${s.tag}-spectator.png` });
      // ...and nothing of the other tournament (every Bravo team and player name carries "BRAVO").
      if (s.tag === 'Alpha') assert.ok(!text.includes('BRAVO'), `Bravo data on Alpha's stage: ${text.slice(0, 400)}`);
      else assert.ok(text.includes('BRAVO'), "Bravo's stage shows Bravo data");

      // Every realtime frame on every page of this tournament is about this tournament.
      const pages: [string, Frame[]][] = [
        ['admin', s.adminFrames],
        ['spectator', s.spectatorFrames],
        ...s.captains.map((c, i) => [`captain ${i + 1}`, c.frames] as [string, Frame[]]),
      ];
      for (const [label, frames] of pages) {
        const snaps = frames.filter(f => f.snapshot);
        assert.ok(snaps.length > 0, `${s.tag} ${label} got snapshots`);
        const foreign = [...new Set(frames.filter(f => !f.url.includes(`/api/realtime/${s.tournamentId}`)).map(f => f.url))];
        assert.deepEqual(foreign, [], `${s.tag} ${label} sockets only on its tournament (${s.tournamentId})`);
        assert.ok(snaps.every(f => f.snapshot!.tournament.id === s.tournamentId), `${s.tag} ${label} snapshots only of its tournament`);
        assert.ok(snaps.every(f => f.snapshot!.bids.every(b => b.tournament_id === s.tournamentId)), `${s.tag} ${label} bids only of its tournament`);
        const seqs = snaps.map(f => `${f.epoch}:${f.seq}`);
        for (let i = 1; i < snaps.length; i++) {
          if (snaps[i].epoch === snaps[i - 1].epoch) assert.ok(snaps[i].seq! > snaps[i - 1].seq!, `${s.tag} ${label} seq increases: ${seqs.join(',')}`);
        }
      }
    }
  });

  it('data stays per tournament: bids, wallets and squads', async () => {
    for (const [s, other] of [[sides.A, sides.B], [sides.B, sides.A]] as const) {
      const auction = (await pageFetch<{ id: string }>(s.admin, 'GET', `/api/tournaments/${s.tournamentId}/auction`)).body;
      const bids = (await pageFetch<{ tournament_id: string; team_id: string }[]>(s.admin, 'GET', `/api/auctions/${auction.id}/bids?limit=200`)).body;
      assert.equal(bids.length, 5);
      assert.ok(bids.every(b => b.tournament_id === s.tournamentId));
      const teams = (await pageFetch<{ id: string; name: string; wallet?: { spent_tokens: number }; members?: { player_id: string }[] }[]>(
        s.admin,
        'GET',
        `/api/tournaments/${s.tournamentId}/teams`,
      )).body;
      assert.equal(teams.length, 4);
      const otherNames = new Set(['Red Lions', 'Blue Sharks', 'Green Hornets', 'Gold Coast, United'].map(n => (other.tag === 'Bravo' ? `Bravo ${n}` : n)));
      assert.ok(teams.every(t => !otherNames.has(t.name)), 'no team of the other tournament');
      const spent = teams.reduce((n, t) => n + (t.wallet?.spent_tokens ?? 0), 0);
      assert.equal(spent, s.sold.reduce((n, x) => n + x.price, 0));
      const squadIds = new Set(teams.flatMap(t => (t.members ?? []).map(m => m.player_id)));
      for (const x of s.sold) assert.ok(squadIds.has(x.playerId), `${x.name} is in a ${s.tag} squad`);
      for (const x of other.sold) assert.ok(!squadIds.has(x.playerId), `${x.name} is not in a ${s.tag} squad`);
    }
  });
});

describe('security spot checks', () => {
  it("A cannot open B's admin; the switcher lists only A's tournament", async () => {
    const A = sides.A;
    const B = sides.B;
    await A.admin.goto(`${WEB}/t/${B.slug}/admin`);
    await waitFor('redirect to the tournament home', () => pathOf(A.admin) === `/t/${B.slug}`);
    assert.equal(await A.admin.getByTestId('tournament-switcher').count(), 0, 'no admin rail on B');
    for (const [method, path, body] of [
      ['PATCH', `/api/tournaments/${B.tournamentId}`, { name: 'pwned' }],
      ['POST', `/api/tournaments/${B.tournamentId}/auction/status`, { status: 'paused' }],
      ['GET', `/api/admin/captains?tournament_id=${B.tournamentId}`, undefined],
      ['GET', `/api/tournaments/${B.tournamentId}/members`, undefined],
    ] as const) {
      assert.equal((await pageFetch(A.admin, method, path, body)).status, 403, `${method} ${path}`);
    }
    await A.admin.goto(`${WEB}/t/${A.slug}/admin`);
    await A.admin.getByTestId('tournament-switcher').click();
    const items: string[] = await A.admin.getByTestId('switcher-item').allInnerTexts();
    assert.equal(items.length, 1, JSON.stringify(items));
    assert.match(items[0], new RegExp(`Alpha Cup ${run}`));
    await A.admin.keyboard.press('Escape');
  });

  it("a captain of A cannot bid in B, nor open B's captain console", async () => {
    const A = sides.A;
    const B = sides.B;
    const capA = A.captains[0].page;
    // Put a player in B's ring so the bid would otherwise be valid.
    const drawn = await pageFetch<{ player_id: string }>(B.admin, 'POST', `/api/tournaments/${B.tournamentId}/auction/nominate`, { random: true });
    assert.equal(drawn.status, 200);
    const bTeams = (await pageFetch<{ id: string }[]>(B.admin, 'GET', `/api/tournaments/${B.tournamentId}/teams`)).body;
    const aTeam = (await pageFetch<{ captainTeam: { id: string } | null }>(capA, 'GET', '/api/auth/me')).body.captainTeam;
    for (const teamId of [bTeams[0].id, aTeam!.id]) {
      const r = await pageFetch(capA, 'POST', `/api/tournaments/${B.tournamentId}/auction/bid`, { player_id: drawn.body.player_id, team_id: teamId, amount: 500 });
      assert.equal(r.status, 403, `bid with team ${teamId}: ${JSON.stringify(r.body)}`);
    }
    const auctionB = (await pageFetch<{ bid_count: number; current_bidder_team_id: string | null }>(B.admin, 'GET', `/api/tournaments/${B.tournamentId}/auction`)).body;
    assert.equal(auctionB.bid_count, 0);
    assert.equal(auctionB.current_bidder_team_id, null);
    await capA.goto(`${WEB}/t/${B.slug}/captain/auction`);
    await waitFor("captain of A is sent to B's public home", () => pathOf(capA) === `/t/${B.slug}`);
    // Back to its own console for later steps.
    await capA.goto(`${WEB}/t/${A.slug}/captain/auction`);
    await B.admin.goto(`${WEB}/t/${B.slug}/admin/auction`);
    await pageFetch(B.admin, 'POST', `/api/tournaments/${B.tournamentId}/auction/unsold`, { player_id: drawn.body.player_id });
  });

  it('a private tournament is hidden from everyone but its organiser', async () => {
    const B = sides.B;
    const slug = `bravo-private-${run}`;
    await timed('Bravo: private wizard', () => createWithWizard(B.admin, WEB, { name: `Bravo Private ${run}`, slug, isPublic: false }));
    const { page: anon } = await newPage('anonymous');
    await anon.goto(`${WEB}/t/${slug}`);
    await anon.getByTestId('tournament-not-found').waitFor();
    await anon.goto(`${WEB}/t/${slug}/auction`);
    await anon.getByTestId('tournament-not-found').waitFor();
    assert.equal((await pageFetch(anon, 'GET', `/api/tournament?slug=${slug}`)).status, 404);
    await anon.goto(`${WEB}/`);
    await anon.getByTestId('landing-page').waitFor();
    assert.ok(!(await anon.locator('body').innerText()).includes(`Bravo Private ${run}`));
    // Another organiser and another tournament's captain get the same 404.
    await sides.A.admin.goto(`${WEB}/t/${slug}/admin`);
    await sides.A.admin.getByTestId('tournament-not-found').waitFor();
    assert.equal((await pageFetch(sides.A.captains[0].page, 'GET', `/api/tournament?slug=${slug}`)).status, 404);
    // Its owner sees it.
    assert.equal((await pageFetch(B.admin, 'GET', `/api/tournament?slug=${slug}`)).status, 200);
  });
});

describe('co-admin', () => {
  it("A invites B as co-admin; B accepts and sees both tournaments; B runs A's auction", async () => {
    const A = sides.A;
    const B = sides.B;
    await A.admin.goto(`${WEB}/t/${A.slug}/admin/members`);
    await A.admin.getByTestId('members-invite').click();
    const link: string = await waitFor('co-admin link', async () => {
      const v: string = await A.admin.getByTestId('members-link').inputValue().catch(() => '');
      return v.includes('/join#') ? v : '';
    });

    await timed('Bravo: accept co-admin invite', async () => {
      await B.admin.goto(link);
      await B.admin.getByTestId('join-accept').click();
      await B.admin.waitForURL(new RegExp(`/t/${A.slug}/admin$`), { timeout: 20_000 });
    });
    await B.admin.goto(`${WEB}/dashboard`);
    await B.admin.getByTestId('dashboard-page').waitFor();
    // The cards arrive after the page shell: wait for all three before reading them.
    await waitFor('three tournament cards', async () => (await B.admin.getByTestId('tournament-card').count()) === 3);
    const slugs: string[] = await B.admin.getByTestId('tournament-card').evaluateAll((els: Element[]) => els.map(e => e.getAttribute('data-slug')!));
    assert.deepEqual([...slugs].sort(), [A.slug, B.slug, `bravo-private-${run}`].sort());

    // A sees B in its members list as co-admin.
    await A.admin.reload();
    await waitFor('B listed as co-admin', async () => (await A.admin.getByTestId('member-row').allInnerTexts()).some((t: string) => t.includes(B.who.name)));

    // The co-admin runs A's auction from the console: draw, a captain bids, sell.
    const coFrames = captureFrames(B.admin);
    await B.admin.goto(`${WEB}/t/${A.slug}/admin/auction`);
    await waitFor('console snapshot', () => latest(coFrames) || latest(A.captains[0].frames));
    const playerId = await timed('co-admin: draw', () => drawNext(B.admin, coFrames, null));
    const base = latest(coFrames)?.auction?.bid_count ?? 0;
    await captainBid(A.captains[0].page, coFrames, base + 1);
    const { price } = await timed('co-admin: sell', () => sell(B.admin, coFrames, playerId));
    assert.ok(price >= 50);
    const ap = (await pageFetch<{ player_id: string; status: string; winning_team_id: string }[]>(A.admin, 'GET', `/api/tournaments/${A.tournamentId}/auction-players`)).body;
    assert.equal(ap.find(p => p.player_id === playerId)?.status, 'sold');
    // B still cannot run A's owner-only actions.
    assert.equal((await pageFetch(B.admin, 'DELETE', `/api/tournaments/${A.tournamentId}`, { confirm_name: `Alpha Cup ${run}` })).status, 403);
  });

  it('phone (390x844): sign-in, wizard step 2 and the account page fit without scrolling', async () => {
    const { page } = await newPage('phone', { width: 390, height: 844 });
    const overflow = async (name: string): Promise<number> => {
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${ctx.out}/phone-${name}.png`, fullPage: true });
      return page.evaluate(() => document.documentElement.scrollHeight - document.documentElement.clientHeight);
    };
    await page.goto(`${WEB}/login`);
    await page.getByTestId('google-button').waitFor();
    assert.equal(await page.locator('input[type="password"]').count(), 0, 'no password field');
    const login = await overflow('login');
    await signIn(page, WEB, ctx.google, sides.A.who);
    await waitFor('signed in', () => pathOf(page) !== '/login');
    await page.goto(`${WEB}/new`);
    await page.getByTestId('wizard-name').fill(`Phone Cup ${run}`);
    await waitFor('slug checked', async () => (await page.getByTestId('wizard-slug-status').getAttribute('data-status')) === 'available');
    await page.getByTestId('wizard-next').click();
    await page.getByTestId('wizard-step-2').waitFor();
    const wizard = await overflow('wizard-2');
    await page.goto(`${WEB}/account`);
    await page.getByTestId('account-page').waitFor();
    const account = await overflow('account');
    assert.deepEqual({ login, wizard, account }, { login: 0, wizard: 0, account: 0 });
  });

  it('no unexpected page errors', () => {
    assert.deepEqual(errors.errors, []);
  });
});
