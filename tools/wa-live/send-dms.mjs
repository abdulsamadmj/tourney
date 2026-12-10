/**
 * Sends every player their private sign-in link in a direct WhatsApp message from the live-updates
 * account (owner, 2026-12-11: "send each player their link ... send each captains their link to set
 * lineup ... make sure you announce in the group before sending links ... for badminton too"). The
 * links come from scripts/player-links.ts (a private JSON file, never in the repo).
 *
 *   node send-dms.mjs --links <file.json> [--announce <group name>] [--only <phone>] [--dry-run] [--gap 10-180]
 *
 * Uses the same linked-device session as live.mjs (%USERPROFILE%\.spacebar-wa-live\auth). Only ONE
 * connection may use it at a time: stop the "Spacebar Live WhatsApp Updates" task first, start it
 * again after (send-dms.ps1 does both). One message per phone number (a badminton player in two
 * events gets both links in it), one at a time with a random gap of 10 s to 3 min (owner, 2026-12-11; a burst of messages to people who
 * never chatted with the account can get it restricted). Every result is written back to
 * <file>.sent.json, so a second run sends only what is missing. Phone numbers and links are never
 * printed or logged.
 *
 * --announce <group>  first tell the tournament's group what the links are and that they are
 *                     coming (once: remembered in <file>.sent.json), wait a minute, then send.
 * --only <phone>      a test: the first player's message sent to <phone> instead.
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const HOME = process.env.WA_LIVE_HOME || join(homedir(), '.spacebar-wa-live');
const AUTH_DIR = join(HOME, 'auth');
const LOG_FILE = join(HOME, 'dms.log');
const argv = process.argv.slice(2);
const opt = n => {
  const i = argv.indexOf(`--${n}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const DRY = argv.includes('--dry-run');
const file = opt('links');
if (!file || !existsSync(file)) {
  console.error('--links <file.json> (from scripts/player-links.ts) is required');
  process.exit(1);
}
const [gapMin, gapMax] = (opt('gap') ?? '10-180').split('-').map(Number);
const only = opt('only') ? String(opt('only')).replace(/\D/g, '') : null;
const announceTo = opt('announce') ?? null;

const log = (event, data = {}) => {
  const line = JSON.stringify({ at: new Date().toISOString(), event, ...data });
  console.log(line);
  try {
    appendFileSync(LOG_FILE, line + '\n');
  } catch {}
};

const data = JSON.parse(readFileSync(file, 'utf8'));
const sentFile = `${file}.sent.json`;
const sent = existsSync(sentFile) ? JSON.parse(readFileSync(sentFile, 'utf8')) : {};
const firstName = n => String(n).trim().split(/\s+/)[0];
const badminton = data.sport === 'badminton';
const PRIVATE = "it signs you in, so please don't share it";

/** Everyone's links, one message per phone. */
const byPhone = new Map();
for (const l of data.links) if (l.phone) byPhone.set(l.phone, [...(byPhone.get(l.phone) ?? []), l]);
const keyOf = ls => ls.map(l => l.player_id).join('+');

/** The message for one person: captains get the lineup part; badminton lists each event's link. */
function message(ls, tournament) {
  const l = ls[0];
  if (badminton) {
    const event = x => `🏸 *${x.category_name ?? x.category ?? 'Your event'}*${x.team && x.team.includes(' / ') ? ` (${x.team})` : ''}`;
    return [
      `Hi ${firstName(l.name)}! 👋🏸\nYour *${tournament}* player page is ready.`,
      'Open it to see your matches and court times, results and stats (wins, games, points), follow the draw as it goes, and change your photo.',
      ls.length === 1
        ? `${event(l)}\nYour private link (${PRIVATE}):\n${l.url}`
        : `You play in ${ls.length} events, one private link each (${PRIVATE}):\n\n${ls.map(x => `${event(x)}\n${x.url}`).join('\n\n')}`,
    ].join('\n\n');
  }
  const hi = `Hi ${firstName(l.name)}! 👋⚽`;
  const keep = `Your private link (${PRIVATE}):\n${l.url}`;
  if (l.captain) {
    return [
      `${hi}\nYou're the captain of *${l.team}* 🅒 at *${tournament}*.`,
      'Open your link to:\n• set your *lineup* for each match before kick-off\n• see your squad, fixtures and results\n• open your player page and change your photo',
      keep,
    ].join('\n\n');
  }
  return [
    `${hi}\nYour *${tournament}* player page is ready${l.team ? ` (${l.team})` : ''}.`,
    "Open it to see your stats (goals, assists, cards), your team's fixtures and results, and to change your photo.",
    keep,
  ].join('\n\n');
}

/** How long the messages take at the average gap ("hour", "2 hours"). */
function window() {
  const hours = Math.max(1, Math.ceil((byPhone.size * (gapMin + gapMax)) / 2 / 3600));
  return hours === 1 ? 'hour' : `${hours} hours`;
}

/** The group post before the links: what they are, who gets what, keep it private. */
function announcement(tournament) {
  const head = `📲 *${tournament}: your personal links are on the way*`;
  const how = `Over the next ${window()} every player gets a private WhatsApp message from this number with their own link to the tournament app (one at a time, so it takes a while):`;
  const lock = "🔒 The link signs you in as you: please don't share it. No message by then? Ask the organisers.";
  if (badminton) {
    return [
      head,
      how,
      '🏸 Your player page: your matches and court times, results, your stats (wins, games, points), the draw of every event as it goes, and you can change your photo. Playing in two events? One link for each, in the same message.',
      lock,
    ].join('\n\n');
  }
  return [
    head,
    how,
    "⚽ *Players*: your player page with your stats (goals, assists, cards), your team's fixtures and results, and you can change your photo.",
    "🅒 *Captains*: the same, plus setting your team's *lineup* for every match before kick-off (it shows on the big screen and in these match updates).",
    lock,
  ].join('\n\n');
}

const queue = [...byPhone.entries()].filter(([, ls]) => !sent[keyOf(ls)]);
log('dms_start', { people: byPhone.size, links: data.links.length, to_send: only ? 1 : queue.length, without_phone: data.links.filter(l => !l.phone).length, dry: DRY });
if (DRY) {
  const mask = ls => ls.map(l => ({ ...l, url: 'https://…/invite#…' }));
  if (announceTo) console.log(`--- group announcement (${announceTo}) ---\n${announcement(data.tournament)}`);
  const multi = [...byPhone.values()].find(ls => ls.length > 1);
  if (multi) console.log(`--- sample (${multi.length} events) ---\n${message(mask(multi), data.tournament)}`);
  console.log(`--- sample (player) ---\n${message(mask([data.links.find(l => !l.captain) ?? data.links[0]]), data.tournament)}`);
  const cap = data.links.find(l => l.captain);
  if (cap) console.log(`--- sample (captain) ---\n${message(mask([cap]), data.tournament)}`);
  process.exit(0);
}

const { default: makeWASocket, Browsers, useMultiFileAuthState } = await import('@whiskeysockets/baileys');
const { default: pino } = await import('pino');
const { state: auth, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
const sock = makeWASocket({ auth, logger: pino({ level: 'silent' }), browser: Browsers.windows('Desktop'), markOnlineOnConnect: false, syncFullHistory: false });
sock.ev.on('creds.update', saveCreds);
await new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error('connect timeout')), 60_000);
  sock.ev.on('connection.update', ({ connection, qr }) => {
    if (qr) rej(new Error('not linked: run live.mjs once to link the account'));
    if (connection === 'open') {
      clearTimeout(t);
      res();
    }
  });
});
log('connected');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const save = () => writeFileSync(sentFile, JSON.stringify(sent, null, 1), { mode: 0o600 });

if (announceTo && !only && !sent.__announced) {
  const groups = Object.values(await sock.groupFetchAllParticipating());
  const g = groups.find(x => x.subject?.trim().toLowerCase() === announceTo.trim().toLowerCase());
  if (!g) {
    // No announcement, no links: the group has to hear first.
    log('announce_failed', { reason: 'group_not_found' });
    await sleep(2000);
    process.exit(1);
  }
  await sock.sendMessage(g.id, { text: announcement(data.tournament) });
  sent.__announced = { at: new Date().toISOString() };
  save();
  log('announced');
  await sleep(60_000);
}

const targets = only ? [[`+${only}`, [data.links.find(l => !l.captain) ?? data.links[0]], true]] : queue.map(([p, ls]) => [p, ls, false]);
let ok = 0;
let failed = 0;
for (const [i, [phone, ls, test]] of targets.entries()) {
  const key = keyOf(ls);
  try {
    const [hit] = await sock.onWhatsApp(phone.replace(/\D/g, ''));
    if (!hit?.exists) {
      failed++;
      if (!test) sent[key] = { status: 'not_on_whatsapp', at: new Date().toISOString() };
      log('dm_skip', { n: i + 1, players: key, reason: 'not_on_whatsapp' });
      save();
      continue;
    }
    await sock.sendMessage(hit.jid, { text: message(ls, data.tournament) });
    ok++;
    if (!test) sent[key] = { status: 'sent', at: new Date().toISOString(), captain: ls.some(l => l.captain) };
    log('dm_sent', { n: i + 1, of: targets.length, players: key, links: ls.length, captain: ls.some(l => l.captain) });
    save();
  } catch (e) {
    failed++;
    log('dm_failed', { n: i + 1, players: key, message: String(e?.message ?? e).slice(0, 200) });
  }
  if (i < targets.length - 1) await sleep((gapMin + Math.random() * (gapMax - gapMin)) * 1000);
}
log('dms_done', { sent: ok, failed });
await sleep(4000);
process.exit(0);
