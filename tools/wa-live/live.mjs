/**
 * SpaceBar live updates on a WhatsApp group (owner, 2026-12-10): every live match moment (kick-off,
 * goals, red cards, half time, full time) and the tournament's big moments (knockouts set,
 * champions) posted to the group as a short video with sound effects and narration.
 *
 * Runs on the organiser's laptop, like the fund listener (tools/wa-listener), but as a SEPARATE
 * WhatsApp account: its own linked-device session in %USERPROFILE%\.spacebar-wa-live (override with
 * WA_LIVE_HOME). It reads the public live API of one tournament (no tokens: the tournament must be
 * public), records each moment as the big screen plays it (render.mjs: the live dashboard in clip
 * mode in Chrome, the same sound cues, the neural narrator; nothing runs on the Worker) and sends
 * it to the group named in config.json, one at a time.
 *
 * Unofficial (Baileys): against WhatsApp's terms, a small risk of that number being restricted; use
 * a number you can lose.
 *
 *   node live.mjs              link (QR page opens), then post live
 *   node live.mjs --dry-run    no WhatsApp: render the live posts into out/ only
 *   node live.mjs --groups     list the groups this account is in, exit
 *   node live.mjs --to <phone> post to one person's chat instead of the group (testing)
 *   node live.mjs --clip ev:<matchId>:<eventId> | stage:knockout | stage:completed | next:<matchId>
 *                              render that one moment into out/, exit (--send posts it too)
 *
 * Env: WA_LIVE_SITE overrides config.workerUrl (a local copy of the site); WA_LIVE_STATE another
 * state file (a test run that should not touch the real posted keys).
 *
 * State (WA_LIVE_HOME): config.json, auth/ (delete to unlink), state.json (posted keys, last stage),
 * qr.html, out/ (videos, kept for a day), live.log.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { exec } from 'node:child_process';
import { announcements, upNextAnnouncement } from './events.mjs';
import { closeRenderer, renderVideo } from './render.mjs';
import { warmUp } from './tts.mjs';

const HOME = process.env.WA_LIVE_HOME || join(homedir(), '.spacebar-wa-live');
const AUTH_DIR = join(HOME, 'auth');
const OUT_DIR = join(HOME, 'out');
const STATE_FILE = process.env.WA_LIVE_STATE || join(HOME, 'state.json');
const QR_FILE = join(HOME, 'qr.html');
const LOG_FILE = join(HOME, 'live.log');
mkdirSync(OUT_DIR, { recursive: true });

const args = new Set(process.argv.slice(2));
const DRY = args.has('--dry-run');
const CLIP_ARG = (() => {
  const i = process.argv.indexOf('--clip');
  return i < 0 ? null : process.argv[i + 1] ?? null;
})();
const SEND = args.has('--send');
const GROUPS = args.has('--groups');
// --to <phone>: send to that person's chat instead of the group (testing the posts). Never logged.
const TO = (() => {
  const i = process.argv.indexOf('--to');
  if (i < 0) return null;
  const digits = String(process.argv[i + 1] ?? '').replace(/\D/g, '');
  if (digits.length < 10) {
    console.error('--to needs a phone number (10 digits are taken as Indian: 91 is added).');
    process.exit(1);
  }
  return digits.length === 10 ? `91${digits}` : digits;
})();

function log(event, data = {}) {
  const line = JSON.stringify({ at: new Date().toISOString(), event, ...data });
  console.log(line);
  try {
    appendFileSync(LOG_FILE, line + '\n');
  } catch {
    // logging never stops the updates
  }
}

const configFile = join(HOME, 'config.json');
if (!existsSync(configFile)) {
  console.error(`No ${configFile}. Copy tools/wa-live/config.example.json there and fill it in (README.md).`);
  process.exit(1);
}
const config = JSON.parse(readFileSync(configFile, 'utf8'));
if (process.env.WA_LIVE_SITE) config.workerUrl = process.env.WA_LIVE_SITE;
if (!config.slug) {
  console.error(`${configFile}: set "slug" (the tournament's address, e.g. "spacebar-cup").`);
  process.exit(1);
}
const API = `${String(config.workerUrl).replace(/\/+$/, '')}/api`;
const TID = config.tournamentId;
const POLL_MS = Math.max(2000, config.pollMs ?? 4000);
/** A moment older than this when first seen (the tool was off) is skipped, not posted late. */
const MAX_AGE_MS = (config.maxLateSeconds ?? 180) * 1000;

const state = existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, 'utf8')) : { posted: [], stage: null };
const posted = new Set(state.posted ?? []);
const saveState = () => writeFileSync(STATE_FILE, JSON.stringify({ posted: [...posted].slice(-2000), stage: state.stage }, null, 1));

async function get(path) {
  const r = await fetch(`${API}${path}`, { headers: { accept: 'application/json', 'user-agent': 'tourney-wa-live' } });
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return r.json();
}

let teams = [];
let teamsAt = 0;
async function loadTeams(force = false) {
  if (force || Date.now() - teamsAt > 60_000) {
    // Logos are stored as site paths (/media/...): the card is a blank page, so make them absolute.
    teams = (await get(`/tournaments/${TID}/teams`)).map(t => ({ ...t, logo_url: t.logo_url ? new URL(t.logo_url, config.workerUrl).href : null }));
    teamsAt = Date.now();
  }
  return teams;
}

async function poll() {
  const [liveMatches, flow] = await Promise.all([get(`/tournaments/${TID}/live-matches`), get(`/tournaments/${TID}/flow`)]);
  return { stage: flow?.flow?.stage ?? null, liveMatches: liveMatches ?? [], matches: flow?.matches ?? [] };
}

/** Old videos out of the way (a day). */
function sweep() {
  const cutoff = Date.now() - 24 * 3600_000;
  for (const f of readdirSync(OUT_DIR)) {
    const p = join(OUT_DIR, f);
    try {
      if (statSync(p).isFile() && statSync(p).mtimeMs < cutoff) rmSync(p);
    } catch {
      // in use
    }
  }
}

// ------------------------------------------------------------------ WhatsApp

let sock = null;
let groupJid = null;
let qrOpened = false;

async function connect(onOpen) {
  const { default: makeWASocket, Browsers, DisconnectReason, useMultiFileAuthState } = await import('@whiskeysockets/baileys');
  const { default: pino } = await import('pino');
  const { default: QRCode } = await import('qrcode');
  mkdirSync(AUTH_DIR, { recursive: true });
  const { state: auth, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
  sock = makeWASocket({
    auth,
    logger: pino({ level: 'silent' }),
    browser: Browsers.windows('Desktop'),
    markOnlineOnConnect: false,
    syncFullHistory: false,
    generateHighQualityLinkPreview: false,
  });
  sock.ev.on('creds.update', saveCreds);
  sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
    if (qr) {
      const img = await QRCode.toDataURL(qr, { width: 420, margin: 2 });
      writeFileSync(
        QR_FILE,
        `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="5"><title>Link the live updates account</title>` +
          `<body style="font:16px system-ui;text-align:center;padding:24px"><h2>Link the SpaceBar live updates account</h2>` +
          `<p>On the phone with the <b>updates</b> WhatsApp account (not the fund one): Linked devices → Link a device, then scan:</p>` +
          `<img src="${img}" width="420" height="420"><p style="color:#666">This page refreshes itself; the code changes every ~20 seconds.</p></body>`,
      );
      log('scan_qr', { file: QR_FILE });
      if (!qrOpened && process.platform === 'win32' && !process.env.WA_LIVE_NO_OPEN) exec(`start "" "${QR_FILE}"`);
      qrOpened = true;
    }
    if (connection === 'open') {
      if (existsSync(QR_FILE)) writeFileSync(QR_FILE, '<!doctype html><meta charset="utf-8"><body style="font:16px system-ui;padding:24px"><h2>Linked ✓</h2><p>You can close this page.</p>');
      log('linked', { account: String(sock.user?.id ?? '').split(':')[0].split('@')[0].replace(/\d(?=\d{4})/g, '•') });
      try {
        await onOpen();
      } catch (e) {
        log('on_open_failed', { message: String(e) });
      }
    }
    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
      if (code === DisconnectReason.loggedOut) {
        log('logged_out', { hint: `Unlinked from the phone. Delete ${AUTH_DIR} and start again to scan a new QR.` });
        process.exit(1);
      }
      log('reconnecting', { code });
      setTimeout(() => connect(onOpen), 3000);
    }
  });
}

async function findGroup() {
  if (TO) {
    const [hit] = await sock.onWhatsApp(TO);
    if (!hit?.exists) {
      log('chat_not_found', { to: '(the --to number)' });
      return null;
    }
    log('chat', { to: 'the --to number' });
    return hit.jid;
  }
  const groups = Object.values(await sock.groupFetchAllParticipating());
  if (GROUPS) {
    for (const g of groups) console.log(`- ${g.subject}`);
    process.exit(0);
  }
  const want = String(config.groupName ?? '').trim().toLowerCase();
  const g = groups.find(x => String(x.subject ?? '').trim().toLowerCase() === want);
  if (!g) {
    log('group_not_found', { groupName: config.groupName, groups: groups.map(x => x.subject) });
    return null;
  }
  log('group', { subject: g.subject });
  return g.id;
}

/** How long to wait for WhatsApp to accept or reject a post (it says so after sendMessage returns). */
const ACK_WAIT_MS = 12_000;

/**
 * Post one video and wait for WhatsApp's verdict: sendMessage returns once the message is on its
 * way, and the server may still reject it. A rejection throws, so the log says post_failed instead
 * of a false "posted". Except error 479 ("stale device session"): with Baileys 7.2.0 it comes back
 * for part of a group's fan-out while members still receive and read the post (seen 2026-12-10:
 * 479 plus read receipts, and the post in the group), so it is logged as post_partial and never
 * retried (a retry would post it twice).
 */
async function send(file, caption) {
  if (!sock || !groupJid) throw new Error('not linked to the group');
  let id = null;
  let settle = null;
  let partial = false;
  const verdict = new Promise(ok => (settle = ok));
  const onUpdate = ups => {
    for (const u of ups) {
      if (!id || u.key.id !== id || u.update.status == null) continue;
      if (u.update.status === 0) {
        const code = u.update.messageStubParameters?.[0] ?? 'error';
        if (code === '479') partial = true;
        else settle({ ok: false, code });
      }
      else if (u.update.status >= 2) settle({ ok: true });
    }
  };
  const onReceipt = rs => rs.some(r => id && r.key.id === id) && settle({ ok: true });
  sock.ev.on('messages.update', onUpdate);
  sock.ev.on('message-receipt.update', onReceipt);
  try {
    // Our own sharp preview and the video's size and length (renderVideo writes them next to it).
    const thumb = existsSync(`${file}.thumb.jpg`) ? readFileSync(`${file}.thumb.jpg`) : undefined;
    const meta = existsSync(`${file}.json`) ? JSON.parse(readFileSync(`${file}.json`, 'utf8')) : {};
    const msg = await sock.sendMessage(groupJid, { video: readFileSync(file), caption, mimetype: 'video/mp4', ...(thumb ? { jpegThumbnail: thumb } : {}), ...meta });
    id = msg?.key?.id ?? null;
    const r = await Promise.race([verdict, new Promise(ok => setTimeout(() => ok({ ok: true, unconfirmed: true }), ACK_WAIT_MS))]);
    if (!r.ok) throw new Error(`WhatsApp rejected the post (error ${r.code})`);
    if (partial) log('post_partial', { code: 479, hint: 'delivered to the group; some devices refused it (stale session): not retried' });
    else if (r.unconfirmed) log('post_unconfirmed', { hint: 'no ack from WhatsApp yet; check the group' });
  } finally {
    sock.ev.off('messages.update', onUpdate);
    sock.ev.off('message-receipt.update', onReceipt);
  }
}

// ------------------------------------------------------------------ the queue

const queue = [];
let working = false;
/** The announcement being rendered or sent (already off the queue, not yet posted). */
let current = null;
async function work() {
  if (working) return;
  working = true;
  try {
    while (queue.length) {
      const a = queue.shift();
      current = a.key;
      const name = `${Date.now()}-${a.kind}`;
      try {
        const t0 = Date.now();
        const file = await renderVideo(a, config, OUT_DIR, name, { home: HOME });
        log('rendered', { key: a.key, kind: a.kind, ms: Date.now() - t0, file });
        if (!DRY) {
          await send(file, a.caption);
          log('posted', { key: a.key, kind: a.kind });
          // Spacing between posts (a goal and the full time whistle can land together).
          await new Promise(r => setTimeout(r, (config.gapSeconds ?? 4) * 1000));
        }
        posted.add(a.key);
        saveState();
      } catch (e) {
        log('post_failed', { key: a.key, message: String(e) });
        posted.add(a.key); // never retried into a flood; it is in the log
        saveState();
      }
    }
  } finally {
    working = false;
    current = null;
  }
}

let last = null;
async function tick() {
  try {
    await loadTeams();
    const next = await poll();
    const prevStage = state.stage;
    const found = announcements(last ?? (prevStage ? { stage: prevStage } : null), next, teams);
    const now = Date.now();
    for (const a of found) {
      if (posted.has(a.key) || current === a.key || queue.some(q => q.key === a.key)) continue;
      const ev = a.key.startsWith('ev:') ? next.liveMatches.flatMap(m => m.events ?? []).find(e => `ev:${e.id}` === a.key) : null;
      const late = ev?.created_at ? now - Date.parse(ev.created_at) > MAX_AGE_MS : false;
      if (late || (!last && !prevStage && a.key.startsWith('stage:'))) {
        posted.add(a.key);
        continue;
      }
      queue.push(a);
      log('queued', { key: a.key, kind: a.kind });
    }
    last = next;
    if (next.stage && next.stage !== state.stage) state.stage = next.stage;
    saveState();
    work();
  } catch (e) {
    log('poll_failed', { message: String(e) });
  }
}

// ------------------------------------------------------------------ one clip

/** `--clip`: the announcement for one clip request (the caption from the live feed when found). */
async function clipAnnouncement(param) {
  const m = /^ev:([^:]+):([^:]+)$/.exec(param);
  if (m) {
    await loadTeams(true);
    const { liveMatches } = await poll();
    const found = announcements(null, { liveMatches, matches: [] }, teams).find(a => a.key === `ev:${m[2]}`);
    return found ?? { key: `ev:${m[2]}`, matchId: m[1], kind: 'event', caption: '' };
  }
  if (param === 'stage:knockout' || param === 'stage:completed') return { key: param, kind: param.slice(6), caption: '' };
  const nx = /^next:([^:]+)$/.exec(param);
  if (nx) {
    await loadTeams(true);
    const { matches } = await poll();
    const m = matches.find(x => x.id === nx[1]);
    if (!m) throw new Error(`--clip: no match ${nx[1]} in the tournament`);
    return upNextAnnouncement(m, teams);
  }
  throw new Error(`--clip: expected ev:<matchId>:<eventId>, stage:knockout, stage:completed or next:<matchId>, got ${param}`);
}

async function renderOne() {
  const a = await clipAnnouncement(CLIP_ARG);
  const t0 = Date.now();
  const file = await renderVideo(a, config, OUT_DIR, `clip-${Date.now()}`, { home: HOME });
  log('clip', { key: a.key, ms: Date.now() - t0, file });
  await closeRenderer();
  return { file, caption: a.caption };
}

// ------------------------------------------------------------------ main

process.on('unhandledRejection', e => log('unhandled', { message: String(e) }));
sweep();

if (CLIP_ARG && !SEND) {
  await renderOne();
  process.exit(0);
}

if (DRY) {
  log('dry_run', { tournament: TID, every_ms: POLL_MS });
  warmUp().then(ok => log(ok ? 'voice_ready' : 'voice_failed'));
  await tick();
  setInterval(tick, POLL_MS);
} else {
  let started = false;
  await connect(async () => {
    groupJid = await findGroup();
    if (!groupJid) return;
    if (CLIP_ARG && SEND) {
      const { file, caption } = await renderOne();
      await send(file, caption);
      log('clip_posted', { file });
      process.exit(0);
    }
    if (!started) {
      started = true;
      log('watching', { tournament: TID, every_ms: POLL_MS });
      warmUp().then(ok => log(ok ? 'voice_ready' : 'voice_failed'));
      await tick();
      setInterval(tick, POLL_MS);
    }
  });
}
