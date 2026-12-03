/**
 * UI flows shared by the specs: Google sign-up, the create wizard, CSV imports, captain links, the
 * auction console and the captain console. Each step goes through the screens (data-testid
 * hooks from docs/design/MULTI_TENANT.md section 4.4), not the API.
 */
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Frame, type Page, hold, pathOf, waitFor } from './browser.ts';
import { googleContinue } from './auth.ts';
import { ROOT } from './env.ts';

export interface Organiser {
  name: string;
  email: string;
  /** Their Google account id at the fake Google (Google is the only organiser sign-in). */
  sub: string;
}

/** /signup: "Continue with Google" as a new Google user; lands on the create wizard (/new). */
export async function signUp(page: Page, web: string, google: string, who: Organiser): Promise<void> {
  const dest = await googleContinue(page, web, google, { sub: who.sub, email: who.email, email_verified: true, name: who.name }, { from: '/signup' });
  assert.equal(dest, '/new', `Google sign-up of ${who.email}`);
  await page.getByTestId('wizard-name').waitFor();
}

export interface WizardInput {
  name: string;
  slug: string;
  date?: string;
  isPublic?: boolean;
  rules?: Partial<Record<'teams' | 'budget' | 'minSquad' | 'maxSquad' | 'minBid' | 'increment' | 'timer', number>>;
}

/** /new: both steps, then lands on /t/<slug>/admin/setup. */
export async function createWithWizard(page: Page, web: string, input: WizardInput): Promise<void> {
  if (pathOf(page) !== '/new') await page.goto(`${web}/new`);
  await page.getByTestId('wizard-name').fill(input.name);
  const slug = page.getByTestId('wizard-slug');
  await slug.fill(input.slug);
  await waitFor(`slug ${input.slug} available`, async () => (await page.getByTestId('wizard-slug-status').getAttribute('data-status')) === 'available');
  if (input.date) await page.getByTestId('wizard-date').fill(input.date);
  await page.getByTestId(input.isPublic === false ? 'wizard-private' : 'wizard-public').click();
  await page.getByTestId('wizard-next').click();
  await page.getByTestId('wizard-step-2').waitFor();
  for (const [k, v] of Object.entries(input.rules ?? {})) await page.getByTestId(`wizard-${k}`).fill(String(v));
  await page.getByTestId('wizard-create').click();
  await page.waitForURL(new RegExp(`/t/${input.slug}/admin/setup$`), { timeout: 20_000 });
  await page.getByTestId('setup-page').first().waitFor();
}

/** Copies of public/samples with every team and player name tagged, so two tournaments differ on screen. */
export function taggedSamples(dir: string, tag: string): { teams: string; players: string } {
  const teamNames = ['Red Lions', 'Blue Sharks', 'Green Hornets', 'Gold Coast, United'];
  let teams = readFileSync(join(ROOT, 'public/samples/teams.csv'), 'utf8');
  let players = readFileSync(join(ROOT, 'public/samples/players.csv'), 'utf8');
  for (const n of teamNames) {
    teams = teams.replace(n.includes(',') ? `"${n}"` : `\n${n},`, n.includes(',') ? `"${tag} ${n}"` : `\n${tag} ${n},`);
    players = players.replace(`,${n},`, `,${tag} ${n},`);
  }
  players = players
    .split('\n')
    // "Diego Ramos" -> "Diego Ramos-Bravo": the stages show surnames, so tag the last word.
    .map((line, i) => (i === 0 || !line.trim() ? line : line.replace(/^([^,]+),/, `$1-${tag},`)))
    .join('\n');
  const t = join(dir, `${tag.toLowerCase()}-teams.csv`);
  const p = join(dir, `${tag.toLowerCase()}-players.csv`);
  writeFileSync(t, teams);
  writeFileSync(p, players);
  return { teams: t, players: p };
}

export function sampleFiles(): { teams: string; players: string } {
  return { teams: join(ROOT, 'public/samples/teams.csv'), players: join(ROOT, 'public/samples/players.csv') };
}

/** Minimal RFC 4180 parser for the invite-links CSV. */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const src = text.replace(/^﻿/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  const [head, ...body] = rows.filter(r => r.some(Boolean));
  return body.map(r => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}

/**
 * Setup page: teams CSV (downloads the captains' invite links), then players CSV.
 * Returns the invite links from the downloaded CSV.
 */
export async function importOnSetup(page: Page, files: { teams: string; players: string }): Promise<{ team: string; captain: string; url: string }[]> {
  await page.getByTestId('setup-teams-import').click();
  await page.getByTestId('csv-file').setInputFiles(files.teams);
  await page.getByTestId('import-summary').waitFor();
  await page.getByTestId('import-run').click();
  await page.getByTestId('import-result').waitFor({ timeout: 20_000 });
  const resultText: string = await page.getByTestId('import-result').innerText();
  assert.match(resultText, /Imported 4 teams and 3 captains/);
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('download-invites').click()]);
  const links = parseCsv(readFileSync(await download.path(), 'utf8')).map(r => ({ team: r.team, captain: r.captain, url: r.invite_url }));
  assert.equal(links.length, 3);
  await page.getByRole('button', { name: 'Done' }).click();

  await page.getByTestId('setup-players-import').click();
  await page.getByTestId('csv-file').setInputFiles(files.players);
  await page.getByTestId('import-summary').waitFor();
  await page.getByTestId('import-run').click();
  await page.getByTestId('import-result').waitFor({ timeout: 20_000 });
  assert.match(await page.getByTestId('import-result').innerText(), /Imported 10 players \(6 in the auction pool, 4 pre-registered\)/);
  await page.getByRole('button', { name: 'Done' }).click();
  return links;
}

/** Captains page: a captain and link for a team that has none. Returns the invite URL. */
export async function createCaptainLink(page: Page, web: string, slug: string, team: string, captain: string): Promise<string> {
  await page.goto(`${web}/t/${slug}/admin/captains`);
  await page.getByTestId('captain-name').fill(captain);
  await page.getByTestId('captain-team').selectOption({ label: team });
  await page.getByRole('button', { name: /Create captain and link/ }).click();
  const url: string = await waitFor('invite link shown', async () => {
    const v: string = await page.getByTestId('invite-url').first().inputValue();
    return v.includes('/invite#') ? v : '';
  });
  return url;
}

/** Latest snapshot in the frames of one page. */
export function latest(frames: Frame[]): NonNullable<Frame['snapshot']> | null {
  for (let i = frames.length - 1; i >= 0; i--) if (frames[i].snapshot) return frames[i].snapshot!;
  return null;
}

/** The auction console's "In ring" panel. */
export const ring = (page: Page) => page.getByRole('region', { name: 'In ring' });

/** Console: Start (pending -> active). */
export async function startAuction(page: Page): Promise<void> {
  const start = ring(page).getByRole('button', { name: /^Start/ });
  await start.click();
  await ring(page).getByRole('button', { name: /^Pause/ }).waitFor({ timeout: 15_000 });
}

/** Console: Draw (random draw). Returns the drawn player's id once a snapshot shows it in the ring. */
export async function drawNext(page: Page, frames: Frame[], before: string | null): Promise<string> {
  await ring(page).getByRole('button', { name: /^Draw/ }).click();
  return waitFor('a newly drawn player in a snapshot', () => {
    const s = latest(frames);
    const id = s?.auction?.current_player_id ?? null;
    return id && id !== before ? id : null;
  });
}

/** Captain console: press the big bid button and wait until a snapshot shows `count` bids. */
export async function captainBid(page: Page, frames: Frame[], count: number): Promise<number> {
  const button = page.getByRole('button', { name: /^Bid \d+ tokens$/ });
  await button.waitFor({ timeout: 15_000 });
  const label: string = await button.getAttribute('aria-label');
  const amount = Number(/\d+/.exec(label)![0]);
  await button.click();
  await waitFor(`bid ${count} (${amount}) in a snapshot`, () => (latest(frames)?.auction?.bid_count ?? 0) >= count);
  return amount;
}

/** Console: hold Sold, then wait for the snapshot that shows the player sold. */
export async function sell(page: Page, frames: Frame[], playerId: string): Promise<{ price: number }> {
  await hold(page, ring(page).getByRole('button', { name: /^Sold/ }));
  const ap = await waitFor(`${playerId} sold in a snapshot`, () =>
    latest(frames)?.auctionPlayers.find(p => p.player_id === playerId && p.status === 'sold'),
  );
  return { price: ap.final_price ?? 0 };
}

export const nameOf = (frames: Frame[], playerId: string): string =>
  latest(frames)?.auctionPlayers.find(p => p.player_id === playerId)?.player?.full_name ?? '';
