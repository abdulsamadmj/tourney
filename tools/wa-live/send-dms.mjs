/**
 * Sends every player their private sign-in link in a direct WhatsApp message from the live-updates
 * account (owner, 2026-12-11: "send each player their link ... send each captains their link to set
 * lineup"). The links come from scripts/player-links.ts (a private JSON file, never in the repo).
 *
 *   node send-dms.mjs --links <file.json> [--only <phone>] [--dry-run] [--gap 20-45]
 *
 * Uses the same linked-device session as live.mjs (%USERPROFILE%\.spacebar-wa-live\auth). Only ONE
 * connection may use it at a time: stop the "Spacebar Live WhatsApp Updates" task first, start it
 * again after (send-dms.ps1 does both). Messages go one at a time with a random gap (a burst of
 * messages to people who never chatted with the account can get it restricted). Every result is
 * written back to <file>.sent.json, so a second run sends only what is missing. Phone numbers and
 * links are never printed or logged.
 *
 * --only <phone>  send just that number's message (a test to yourself: the message of the first
 *                 player, sent to <phone>).
 */
import { existsSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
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
const [gapMin, gapMax] = (opt('gap') ?? '20-45').split('-').map(Number);
const only = opt('only') ? String(opt('only')).replace(/\D/g, '') : null;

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

/** The message for one player: captains get the lineup part. */
function message(l, tournament) {
  const hi = `Hi ${firstName(l.name)}! 👋⚽`;
  const keep = `Your private link (it signs you in, so please don't share it):\n${l.url}`;
  if (l.captain) {
    return [
      `${hi}\nYou're the captain of *${l.team}* 🅒 at *${tournament}*.`,
      `Open your link to:\n• set your *lineup* for each match before kick-off\n• see your squad, fixtures and results\n• open your player page and change your photo`,
      keep,
    ].join('\n\n');
  }
  return [
    `${hi}\nYour *${tournament}* player page is ready${l.team ? ` (${l.team})` : ''}.`,
    `Open it to see your stats (goals, assists, cards), your team's fixtures and results, and to change your photo.`,
    keep,
  ].join('\n\n');
}

const queue = data.links.filter(l => l.phone && !sent[l.player_id]);
log('dms_start', { total: data.links.length, to_send: only ? 1 : queue.length, without_phone: data.links.filter(l => !l.phone).length, dry: DRY });
if (DRY) {
  console.log('--- sample (player) ---\n' + message({ ...(data.links.find(l => !l.captain) ?? data.links[0]), url: 'https://…/invite#…' }, data.tournament));
  console.log('--- sample (captain) ---\n' + message({ ...(data.links.find(l => l.captain) ?? data.links[0]), url: 'https://…/invite#…' }, data.tournament));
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
const targets = only ? [{ ...(data.links.find(l => !l.captain) ?? data.links[0]), phone: `+${only}`, test: true }] : queue;
let ok = 0;
let failed = 0;
for (const [i, l] of targets.entries()) {
  const digits = l.phone.replace(/\D/g, '');
  try {
    const [hit] = await sock.onWhatsApp(digits);
    if (!hit?.exists) {
      failed++;
      if (!l.test) sent[l.player_id] = { status: 'not_on_whatsapp', at: new Date().toISOString() };
      log('dm_skip', { n: i + 1, player: l.player_id, reason: 'not_on_whatsapp' });
      save();
      continue;
    }
    await sock.sendMessage(hit.jid, { text: message(l, data.tournament) });
    ok++;
    if (!l.test) sent[l.player_id] = { status: 'sent', at: new Date().toISOString(), captain: l.captain };
    log('dm_sent', { n: i + 1, of: targets.length, player: l.player_id, captain: l.captain });
    save();
  } catch (e) {
    failed++;
    log('dm_failed', { n: i + 1, player: l.player_id, message: String(e?.message ?? e).slice(0, 200) });
  }
  if (i < targets.length - 1) await sleep((gapMin + Math.random() * (gapMax - gapMin)) * 1000);
}
log('dms_done', { sent: ok, failed });
await sleep(4000);
process.exit(0);
