/**
 * SpaceBar live updates on WhatsApp (owner, 2026-12-10): every live match moment and the
 * tournament's big moments posted as a short video with sound effects and narration. Football:
 * kick-off, goals, red cards, half time, full time, up next, knockouts set, champions. Badminton
 * (docs/design/BADMINTON.md §4): match start, games won, results, up next per court, the next
 * round drawn, category champions, the tournament completed.
 *
 * Runs on the organiser's laptop, like the fund listener (tools/wa-listener), but as a SEPARATE
 * WhatsApp account: its own linked-device session in %USERPROFILE%\.spacebar-wa-live (override with
 * WA_LIVE_HOME). One WhatsApp session watches several tournaments (config.json `watch`, each with
 * its group or chat); each is read from its public live API (no tokens: it must be public), each
 * moment is recorded as the big screen plays it (render.mjs: the live dashboard in clip mode in
 * Chrome, the same sound cues, the neural narrator; nothing runs on the Worker) and sent to that
 * tournament's group, one post at a time.
 *
 * Unofficial (Baileys): against WhatsApp's terms, a small risk of that number being restricted; use
 * a number you can lose.
 *
 *   node live.mjs              link (QR page opens), then post live
 *   node live.mjs --dry-run    no WhatsApp: render the live posts into out/ only
 *   node live.mjs --groups     list the groups this account is in, exit
 *   node live.mjs --to <phone> post every tournament to one person's chat instead (testing)
 *   node live.mjs --slug <slug>  only that watched tournament (with the options above or below)
 *   node live.mjs --clip ev:<matchId>:<eventId> | next:<matchId> | stage:knockout | stage:completed
 *                        | round:<category>:<round> | champion:<category>
 *                              render that one moment of the first (or --slug) tournament into
 *                              out/, exit (--send posts it too)
 *
 * Env: WA_LIVE_SITE overrides config.workerUrl (a local copy of the site); WA_LIVE_STATE another
 * state file (a test run that should not touch the real posted keys).
 *
 * State (WA_LIVE_HOME): config.json, auth/ (delete to unlink), state.json (per tournament: posted
 * keys, last stage), qr.html, out/ (videos, kept for a day), live.log.
 */
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { exec, execFileSync } from 'node:child_process';
import { announcements, bmChampionAnnouncement, bmCompletedAnnouncement, bmRoundAnnouncement, bmUpNextAnnouncement, upNextAnnouncement } from './events.mjs';
import { clipParam, closeRenderer, renderVideo } from './render.mjs';
import { warmUp } from './tts.mjs';
import { DEFAULT_STORY_KINDS, instagramReady, postStory, refreshIfDue } from './instagram.mjs';

const HOME = process.env.WA_LIVE_HOME || join(homedir(), '.spacebar-wa-live');
const AUTH_DIR = join(HOME, 'auth');
const OUT_DIR = join(HOME, 'out');
const STATE_FILE = process.env.WA_LIVE_STATE || join(HOME, 'state.json');
const QR_FILE = join(HOME, 'qr.html');
const LOG_FILE = join(HOME, 'live.log');
mkdirSync(OUT_DIR, { recursive: true });

const args = new Set(process.argv.slice(2));
const argOf = name => {
  const i = process.argv.indexOf(name);
  return i < 0 ? null : (process.argv[i + 1] ?? null);
};
const DRY = args.has('--dry-run');
const CLIP_ARG = argOf('--clip');
const SEND = args.has('--send');
const GROUPS = args.has('--groups');
const ONLY = argOf('--slug');

/** A phone number as WhatsApp's id digits (10 digits are taken as Indian: 91 is added), or null. */
function phoneDigits(raw) {
  const digits = String(raw ?? '').replace(/\D/g, '');
  if (digits.length < 10) return null;
  return digits.length === 10 ? `91${digits}` : digits;
}
// --to <phone>: send to that person's chat instead of the groups (testing the posts). Never logged.
const TO = (() => {
  if (!args.has('--to')) return null;
  const d = phoneDigits(argOf('--to'));
  if (!d) {
    console.error('--to needs a phone number (10 digits are taken as Indian: 91 is added).');
    process.exit(1);
  }
  return d;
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
const SITE = String(config.workerUrl ?? '').replace(/\/+$/, '');
const API = `${SITE}/api`;
const POLL_MS = Math.max(2000, config.pollMs ?? 4000);
/** A moment older than this when first seen (the tool was off) is skipped, not posted late. */
const MAX_AGE_MS = (config.maxLateSeconds ?? 180) * 1000;

/**
 * The watched tournaments: `watch: [{slug, groupName | to, narration?, crowd?}]`, or the older
 * single-tournament config ({slug, tournamentId, groupName}).
 */
const declared = Array.isArray(config.watch) && config.watch.length ? config.watch : config.slug ? [{ slug: config.slug, tournamentId: config.tournamentId, groupName: config.groupName, to: config.to }] : [];
const watches = declared
  .filter(w => w && typeof w.slug === 'string' && w.slug.trim())
  .filter(w => !ONLY || w.slug === ONLY)
  .map(w => ({
    slug: w.slug.trim(),
    spec: w,
    tid: w.tournamentId ?? null,
    sport: 'football',
    name: w.tournamentName ?? config.tournamentName ?? null,
    categories: [],
    cfg: { ...config, ...w, slug: w.slug.trim() },
    teams: [],
    infoAt: 0,
    last: null,
    jid: null,
    started: false,
  }));
if (!watches.length) {
  console.error(ONLY ? `--slug ${ONLY}: not in ${configFile} ("watch").` : `${configFile}: add "watch": [{ "slug": "<tournament address>", "groupName": "<group>" }] (README.md).`);
  process.exit(1);
}

// ------------------------------------------------------------------ state (per tournament)

const rawState = existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, 'utf8')) : {};
/** slug -> { posted: Set, stage } (state.json: { slugs: { <slug>: { posted: [], stage } }, posted, stage }). */
const stateBySlug = new Map(Object.entries(rawState.slugs ?? {}).map(([slug, s]) => [slug, { posted: new Set(s.posted ?? []), stage: s.stage ?? null }]));
// The single-tournament state of older versions belongs to that tournament (the old config's slug).
if (Array.isArray(rawState.posted) && !rawState.slugs) {
  const slug = config.slug ?? declared[0]?.slug;
  if (slug) stateBySlug.set(slug, { posted: new Set(rawState.posted), stage: rawState.stage ?? null });
}
const stateOf = slug => {
  if (!stateBySlug.has(slug)) stateBySlug.set(slug, { posted: new Set(), stage: null });
  return stateBySlug.get(slug);
};
const saveState = () => {
  const slugs = Object.fromEntries([...stateBySlug].map(([slug, s]) => [slug, { posted: [...s.posted].slice(-2000), stage: s.stage }]));
  // The first tournament's keys also at the top (the older single-tournament format), so going
  // back to an older version never posts that tournament's moments twice.
  const first = slugs[declared[0]?.slug] ?? { posted: [], stage: null };
  writeFileSync(STATE_FILE, JSON.stringify({ posted: first.posted, stage: first.stage, slugs }, null, 1));
};

// ------------------------------------------------------------------ the API

async function get(path) {
  const r = await fetch(`${API}${path}`, { headers: { accept: 'application/json', 'user-agent': 'tourney-wa-live' } });
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return r.json();
}

const parseJson = v => {
  if (typeof v !== 'string') return v ?? null;
  try {
    return JSON.parse(v);
  } catch {
    return null;
  }
};

/** The tournament (id, sport, name, badminton categories) and its teams, refreshed every minute. */
async function loadInfo(w, force = false) {
  if (!force && Date.now() - w.infoAt < 60_000) return;
  try {
    const bundle = await get(`/tournament?slug=${encodeURIComponent(w.slug)}`);
    const t = bundle?.tournament;
    if (t?.id) {
      w.tid = t.id;
      w.sport = t.sport === 'badminton' ? 'badminton' : 'football';
      w.name = t.name ?? w.name;
      const extra = parseJson(bundle.settings?.extra_settings) ?? {};
      w.categories = Array.isArray(extra?.badminton?.categories) ? extra.badminton.categories : [];
    }
  } catch (e) {
    // An older site without the slug lookup: the configured tournamentId (football) still works.
    if (!w.tid) throw e;
  }
  if (!w.tid) throw new Error(`tournament ${w.slug} not found (is it public?)`);
  // Badminton has no crowd and no narrator unless the watch asks for them.
  w.cfg = {
    ...config,
    ...w.spec,
    slug: w.slug,
    narration: w.spec.narration ?? (w.sport === 'badminton' ? false : config.narration),
    crowd: w.spec.crowd ?? (w.sport === 'badminton' ? false : config.crowd),
  };
  // Logos are stored as site paths (/media/...): the card is a blank page, so make them absolute.
  w.teams = (await get(`/tournaments/${w.tid}/teams`)).map(t => ({ ...t, logo_url: t.logo_url ? new URL(t.logo_url, SITE).href : null }));
  w.infoAt = Date.now();
}

async function poll(w) {
  const [liveMatches, flow] = await Promise.all([get(`/tournaments/${w.tid}/live-matches`), get(`/tournaments/${w.tid}/flow`)]);
  return {
    sport: w.sport,
    name: w.name,
    categories: w.categories,
    stage: flow?.flow?.stage ?? null,
    liveMatches: liveMatches ?? [],
    matches: flow?.matches ?? [],
  };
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

/** Each watch's chat: the --to number, its own `to` number, or its group (by exact name). */
async function findTargets() {
  const needGroups = GROUPS || (!TO && watches.some(w => !w.spec.to));
  const groups = needGroups ? Object.values(await sock.groupFetchAllParticipating()) : [];
  if (GROUPS) {
    for (const g of groups) console.log(`- ${g.subject}`);
    process.exit(0);
  }
  for (const w of watches) {
    const number = TO ?? phoneDigits(w.spec.to);
    if (TO || w.spec.to) {
      const [hit] = number ? await sock.onWhatsApp(number) : [];
      w.jid = hit?.exists ? hit.jid : null;
      // The number itself is never logged.
      log(w.jid ? 'chat' : 'chat_not_found', { slug: w.slug, to: TO ? 'the --to number' : "the watch's number" });
      continue;
    }
    const want = String(w.spec.groupName ?? '').trim().toLowerCase();
    const g = groups.find(x => String(x.subject ?? '').trim().toLowerCase() === want);
    w.jid = g?.id ?? null;
    if (g) log('group', { slug: w.slug, subject: g.subject });
    else log('group_not_found', { slug: w.slug, groupName: w.spec.groupName, groups: groups.map(x => x.subject) });
  }
}

/** How long to wait for WhatsApp to accept or reject a post (it says so after sendMessage returns). */
const ACK_WAIT_MS = 12_000;

/**
 * Post one video (or, with no file, a text) and wait for WhatsApp's verdict: sendMessage returns
 * once the message is on its way, and the server may still reject it. A rejection throws, so the
 * log says post_failed instead of a false "posted". Except error 479 ("stale device session"):
 * with Baileys 7.2.0 it comes back for part of a group's fan-out while members still receive and
 * read the post (seen 2026-12-10: 479 plus read receipts, and the post in the group), so it is
 * logged as post_partial and never retried (a retry would post it twice).
 */
async function send(jid, file, caption) {
  if (!sock || !jid) throw new Error('not linked to the chat');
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
      } else if (u.update.status >= 2) settle({ ok: true });
    }
  };
  const onReceipt = rs => rs.some(r => id && r.key.id === id) && settle({ ok: true });
  sock.ev.on('messages.update', onUpdate);
  sock.ev.on('message-receipt.update', onReceipt);
  try {
    let content = { text: caption };
    if (file) {
      // Our own sharp preview and the video's size and length (renderVideo writes them next to it).
      const thumb = existsSync(`${file}.thumb.jpg`) ? readFileSync(`${file}.thumb.jpg`) : undefined;
      const meta = existsSync(`${file}.json`) ? JSON.parse(readFileSync(`${file}.json`, 'utf8')) : {};
      content = { video: readFileSync(file), caption, mimetype: 'video/mp4', ...(thumb ? { jpegThumbnail: thumb } : {}), ...meta };
    }
    const msg = await sock.sendMessage(jid, content);
    id = msg?.key?.id ?? null;
    const r = await Promise.race([verdict, new Promise(ok => setTimeout(() => ok({ ok: true, unconfirmed: true }), ACK_WAIT_MS))]);
    if (!r.ok) throw new Error(`WhatsApp rejected the post (error ${r.code})`);
    if (partial) log('post_partial', { code: 479, hint: 'delivered to the group; some devices refused it (stale session): not retried' });
    else if (r.unconfirmed) log('post_unconfirmed', { hint: 'no ack from WhatsApp yet; check the chat' });
  } finally {
    sock.ev.off('messages.update', onUpdate);
    sock.ev.off('message-receipt.update', onReceipt);
  }
}

// ------------------------------------------------------------------ the queue (one for every tournament)

/**
 * Instagram Stories: the key moments' clips, after their WhatsApp post. With an Instagram API token
 * (`node instagram.mjs --token`) they are published here, one at a time on their own chain (a story
 * takes a minute to process; WhatsApp never waits for it). Without one (owner, 2026-12-12: Business
 * Suite in their own Chrome, no developer app) each clip is handed off to STORIES_DIR/pending
 * (<name>.mp4 + <name>.json), where a Claude Code session posts it with Business Suite's Create
 * Story through Claude in Chrome and moves it to STORIES_DIR/posted. Per watch `instagram: false`
 * turns it off, `instagram: {kinds: [...]}` picks the moments.
 */
let storyChain = Promise.resolve();
const SITE_FOR_STORIES = process.env.WA_LIVE_STORY_SITE || 'https://tourney.samadmj4.workers.dev';
const STORIES_DIR = join(HOME, 'stories');
function storyWanted(w, a) {
  const ig = w.cfg.instagram ?? config.instagram;
  if (ig === false || TO) return false;
  const kinds = (ig && typeof ig === 'object' && Array.isArray(ig.kinds) && ig.kinds) || DEFAULT_STORY_KINDS;
  return kinds.includes(a.kind);
}
/** Claude in Chrome uploads at most 10 MB a file: a bigger clip is re-encoded smaller for the story. */
const STORY_MAX_BYTES = 9.5 * 1024 * 1024;
function handOffStory(file, w, a) {
  const dir = join(STORIES_DIR, 'pending');
  mkdirSync(dir, { recursive: true });
  const name = basename(file, '.mp4');
  const dest = join(dir, `${name}.mp4`);
  if (statSync(file).size <= STORY_MAX_BYTES) copyFileSync(file, dest);
  else {
    // A video bitrate that lands near 9 MB for the clip's length (audio re-encoded at 128k).
    const seconds = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' })) || 60;
    const kbps = Math.max(800, Math.floor((9 * 1024 * 1024 * 8) / seconds / 1000) - 160);
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', file, '-c:v', 'libx264', '-preset', 'medium', '-b:v', `${kbps}k`, '-maxrate', `${kbps}k`, '-bufsize', `${kbps * 2}k`, '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', dest]);
  }
  writeFileSync(join(dir, `${name}.json`), JSON.stringify({ slug: w.slug, key: a.key, kind: a.kind, caption: a.caption, at: new Date().toISOString() }, null, 1));
  log('story_handed_off', { slug: w.slug, key: a.key, kind: a.kind, file: `${name}.mp4` });
}
if (!DRY) {
  refreshIfDue(log);
  setInterval(() => refreshIfDue(log), 6 * 3600_000).unref?.();
}

const queue = [];
let working = false;
/** The announcement being rendered or sent (`<slug>|<key>`: off the queue, not yet posted). */
let current = null;
const qkey = (w, a) => `${w.slug}|${a.key}`;
async function work() {
  if (working) return;
  working = true;
  try {
    while (queue.length) {
      const { w, a } = queue.shift();
      current = qkey(w, a);
      const st = stateOf(w.slug);
      try {
        let file = null;
        if (clipParam(a)) {
          const t0 = Date.now();
          file = await renderVideo(a, w.cfg, OUT_DIR, `${Date.now()}-${w.slug}-${a.kind}`, { home: HOME });
          log('rendered', { slug: w.slug, key: a.key, kind: a.kind, ms: Date.now() - t0, file });
        }
        if (DRY) {
          if (!file) log('text', { slug: w.slug, key: a.key, caption: a.caption });
        } else {
          await send(w.jid, file, a.caption);
          log('posted', { slug: w.slug, key: a.key, kind: a.kind });
          if (file && storyWanted(w, a)) {
            if (instagramReady()) storyChain = storyChain.then(() => postStory(file, { site: SITE_FOR_STORIES, log: (e, d) => log(e, { slug: w.slug, key: a.key, ...d }) }));
            else {
              try {
                handOffStory(file, w, a);
              } catch (e) {
                log('story_handoff_failed', { slug: w.slug, key: a.key, message: String(e) });
              }
            }
          }
          // Spacing between posts (a goal and the full time whistle can land together).
          await new Promise(r => setTimeout(r, (config.gapSeconds ?? 4) * 1000));
        }
        st.posted.add(a.key);
        saveState();
      } catch (e) {
        log('post_failed', { slug: w.slug, key: a.key, message: String(e) });
        st.posted.add(a.key); // never retried into a flood; it is in the log
        saveState();
      }
    }
  } finally {
    working = false;
    current = null;
  }
}

async function tick(w) {
  try {
    await loadInfo(w);
    const next = await poll(w);
    const st = stateOf(w.slug);
    const prevStage = st.stage;
    const found = announcements(w.last ?? (prevStage ? { stage: prevStage } : null), next, w.teams);
    const now = Date.now();
    for (const a of found) {
      if (st.posted.has(a.key) || current === qkey(w, a) || queue.some(q => q.w === w && q.a.key === a.key)) continue;
      const ev = a.key.startsWith('ev:') ? next.liveMatches.flatMap(m => m.events ?? []).find(e => `ev:${e.id}` === a.key) : null;
      const late = ev?.created_at ? now - Date.parse(ev.created_at) > MAX_AGE_MS : false;
      if (late || (!w.last && !prevStage && a.key.startsWith('stage:'))) {
        st.posted.add(a.key);
        continue;
      }
      queue.push({ w, a });
      log('queued', { slug: w.slug, key: a.key, kind: a.kind });
    }
    w.last = next;
    if (next.stage && next.stage !== st.stage) st.stage = next.stage;
    saveState();
    work();
  } catch (e) {
    log('poll_failed', { slug: w.slug, message: String(e) });
  }
}

function startWatching(w, i) {
  if (w.started) return;
  w.started = true;
  log('watching', { slug: w.slug, every_ms: POLL_MS });
  // Spread the polls of several tournaments over the interval.
  setTimeout(
    () => {
      tick(w);
      setInterval(() => tick(w), POLL_MS);
    },
    Math.round((i * POLL_MS) / watches.length),
  );
}

// ------------------------------------------------------------------ one clip

/** `--clip`: the announcement for one clip request (the caption from the live feed when found). */
async function clipAnnouncement(w, param) {
  await loadInfo(w, true);
  const p = await poll(w);
  const m = /^ev:([^:]+):([^:]+)$/.exec(param);
  if (m) {
    const found = announcements(null, p, w.teams).find(a => a.key === `ev:${m[2]}`);
    return found ?? { key: `ev:${m[2]}`, matchId: m[1], kind: 'event', caption: '' };
  }
  if (param === 'stage:completed' && w.sport === 'badminton') return bmCompletedAnnouncement(p, w.teams);
  if (param === 'stage:knockout' || param === 'stage:completed') return { key: param, kind: param.slice(6), caption: '' };
  const nx = /^next:([^:]+)$/.exec(param);
  if (nx) {
    const x = p.matches.find(y => y.id === nx[1]);
    if (!x) throw new Error(`--clip: no match ${nx[1]} in the tournament`);
    return w.sport === 'badminton' ? bmUpNextAnnouncement(x, w.teams, p) : upNextAnnouncement(x, w.teams);
  }
  const rd = /^round:([^:]+):(\d+)$/.exec(param);
  if (rd) return bmRoundAnnouncement(p, w.teams, rd[1], Number(rd[2]));
  const ch = /^champion:([^:]+)$/.exec(param);
  if (ch) return bmChampionAnnouncement(p, w.teams, ch[1]);
  throw new Error(`--clip: expected ev:<matchId>:<eventId>, next:<matchId>, stage:knockout, stage:completed, round:<category>:<round> or champion:<category>, got ${param}`);
}

async function renderOne(w) {
  const a = await clipAnnouncement(w, CLIP_ARG);
  const t0 = Date.now();
  const file = await renderVideo(a, w.cfg, OUT_DIR, `clip-${Date.now()}`, { home: HOME });
  log('clip', { slug: w.slug, key: a.key, ms: Date.now() - t0, file });
  await closeRenderer();
  return { file, caption: a.caption };
}

// ------------------------------------------------------------------ main

process.on('unhandledRejection', e => log('unhandled', { message: String(e) }));
sweep();

if (CLIP_ARG && !SEND) {
  await renderOne(watches[0]);
  process.exit(0);
}

const anyVoice = () => watches.some(w => w.cfg.narration !== false);

if (DRY) {
  log('dry_run', { tournaments: watches.map(w => w.slug), every_ms: POLL_MS });
  await Promise.all(watches.map(w => loadInfo(w, true).catch(e => log('poll_failed', { slug: w.slug, message: String(e) }))));
  if (anyVoice()) warmUp().then(ok => log(ok ? 'voice_ready' : 'voice_failed'));
  watches.forEach(startWatching);
} else {
  await connect(async () => {
    await findTargets();
    if (CLIP_ARG && SEND) {
      const w = watches[0];
      if (!w.jid) return;
      const { file, caption } = await renderOne(w);
      await send(w.jid, file, caption);
      log('clip_posted', { slug: w.slug, file });
      process.exit(0);
    }
    const ready = watches.filter(w => w.jid);
    await Promise.all(ready.map(w => loadInfo(w, true).catch(e => log('poll_failed', { slug: w.slug, message: String(e) }))));
    if (ready.some(w => !w.started) && anyVoice()) warmUp().then(ok => log(ok ? 'voice_ready' : 'voice_failed'));
    watches.forEach((w, i) => w.jid && startWatching(w, i));
  });
}
