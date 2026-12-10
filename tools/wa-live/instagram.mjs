/**
 * Key moments to Instagram Stories (owner, 2026-12-11: "make the key events post to instagram
 * stories"), next to the WhatsApp posts: the same 1080 x 1920 clip render.mjs made.
 *
 * Instagram has no web upload for Stories, so this uses Meta's official Instagram API with
 * Instagram Login (content publishing, media_type=STORIES; reports/ has the research):
 *   1. the clip is put on the site's public media store (R2 `tourney-media`, key stories/<file>,
 *      served at <site>/media/stories/<file>): Meta downloads it from a public URL;
 *   2. POST /<ig-user-id>/media {media_type: STORIES, video_url} makes a container, polled until
 *      FINISHED;
 *   3. POST /<ig-user-id>/media_publish {creation_id} posts it; the R2 copy is deleted after.
 * The account must be an Instagram professional account (Business). Meta caps API posts at 25 a
 * day: kinds below choose which moments go (config.instagram.kinds), and a day's budget is kept.
 *
 * One-time setup (README.md "Instagram Stories"): in the owner's Meta app (Instagram API with
 * Instagram login), "Generate token" for the account, then
 *   node instagram.mjs --token <token>   checks it and saves it (%USERPROFILE%\.spacebar-wa-live\instagram.json)
 *   node instagram.mjs --status          the account, token age, today's quota
 *   node instagram.mjs --post <file.mp4> post one clip as a story (a test)
 * The token lasts 60 days and is refreshed here every few days while the tool runs, so it never
 * needs a new login unless the password or account type changes. Never printed or logged.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HOME = process.env.WA_LIVE_HOME || join(homedir(), '.spacebar-wa-live');
const TOKEN_FILE = join(HOME, 'instagram.json');
const API = 'https://graph.instagram.com';
const VERSION = 'v25.0';
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..');
const WRANGLER = join(REPO, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const BUCKET = 'tourney-media';
/** Meta's limit is 25 API posts per 24 h; a margin for manual retries. */
const DAILY_BUDGET = 22;
/** Refresh the 60-day token when it is older than this. */
const REFRESH_AFTER_MS = 3 * 86_400_000;

/** Moments posted to Stories unless config.instagram.kinds says otherwise (WhatsApp gets them all). */
// Football: results, the knockouts set, champions. Badminton: each next round drawn and each event's
// champion (40-odd results a day would pass Meta's 25 posts; a watch can add 'bm_result').
export const DEFAULT_STORY_KINDS = ['full_time', 'knockout', 'champions', 'bm_round', 'bm_champion'];

const readToken = () => (existsSync(TOKEN_FILE) ? JSON.parse(readFileSync(TOKEN_FILE, 'utf8')) : null);
const writeToken = t => writeFileSync(TOKEN_FILE, JSON.stringify(t, null, 1), { mode: 0o600 });

async function call(method, path, params, token) {
  const url = new URL(`${API}/${path.startsWith('refresh') ? '' : `${VERSION}/`}${path}`);
  const body = new URLSearchParams({ ...params, access_token: token });
  const r = method === 'GET' ? await fetch(`${url}?${body}`) : await fetch(url, { method, body });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) {
    const e = new Error(j.error?.message ?? `HTTP ${r.status}`);
    e.code = j.error?.code;
    throw e;
  }
  return j;
}

export const instagramReady = () => !!readToken()?.access_token;

/** Saves a token after checking it (the account's id, name and type). */
export async function saveToken(token) {
  const me = await call('GET', 'me', { fields: 'user_id,username,account_type' }, token);
  writeToken({ access_token: token, user_id: String(me.user_id ?? me.id), username: me.username, account_type: me.account_type ?? null, saved_at: new Date().toISOString() });
  return me;
}

/** Refreshes the long-lived token when it is a few days old (a fresh one lasts 60 days). */
export async function refreshIfDue(log = () => {}) {
  const t = readToken();
  if (!t?.access_token) return;
  const age = Date.now() - Date.parse(t.refreshed_at ?? t.saved_at);
  if (age < REFRESH_AFTER_MS) return;
  try {
    const r = await call('GET', 'refresh_access_token', { grant_type: 'ig_refresh_token' }, t.access_token);
    writeToken({ ...t, access_token: r.access_token, refreshed_at: new Date().toISOString(), expires_in: r.expires_in });
    log('ig_token_refreshed', { days: Math.round((r.expires_in ?? 0) / 86400) });
  } catch (e) {
    log('ig_token_refresh_failed', { message: String(e.message).slice(0, 200) });
  }
}

/** Today's posts (UTC day) against the budget. */
function budget() {
  const t = readToken() ?? {};
  const day = new Date().toISOString().slice(0, 10);
  const used = t.day === day ? t.used ?? 0 : 0;
  return { day, used, left: DAILY_BUDGET - used };
}

function spend() {
  const t = readToken();
  const { day, used } = budget();
  writeToken({ ...t, day, used: used + 1 });
}

const wrangler = args => execFileSync(process.execPath, [WRANGLER, ...args], { cwd: REPO, stdio: ['ignore', 'ignore', 'pipe'], encoding: 'utf8' });

/** Puts the clip on the public media store; returns its URL and key. */
function upload(file, site) {
  const key = `stories/${Date.now()}-${basename(file).replace(/[^A-Za-z0-9._-]/g, '_')}`;
  wrangler(['r2', 'object', 'put', `${BUCKET}/${key}`, '--file', file, '--content-type', 'video/mp4', '--remote']);
  return { key, url: `${site.replace(/\/+$/, '')}/media/${key}` };
}

const drop = key => {
  try {
    wrangler(['r2', 'object', 'delete', `${BUCKET}/${key}`, '--remote']);
  } catch {
    // a leftover copy is harmless (and unguessable)
  }
};

const sleep = ms => new Promise(r => setTimeout(r, ms));

/**
 * Posts one clip as a Story. Resolves {id} when published, or {skipped: reason}. Never throws for
 * Instagram's own refusals (they are returned as {failed}), so the WhatsApp posts carry on.
 */
export async function postStory(file, { site, log = () => {} }) {
  const t = readToken();
  if (!t?.access_token) return { skipped: 'not_set_up' };
  if (budget().left <= 0) return { skipped: 'daily_budget' };
  let up = null;
  try {
    up = upload(file, site);
    const c = await call('POST', `${t.user_id}/media`, { media_type: 'STORIES', video_url: up.url }, t.access_token);
    // Video containers are processed asynchronously: poll (up to ~3 minutes).
    let status = 'IN_PROGRESS';
    for (let i = 0; i < 36 && status === 'IN_PROGRESS'; i++) {
      await sleep(5000);
      status = (await call('GET', c.id, { fields: 'status_code' }, t.access_token)).status_code;
    }
    if (status !== 'FINISHED') return { failed: `container ${status}` };
    const p = await call('POST', `${t.user_id}/media_publish`, { creation_id: c.id }, t.access_token);
    spend();
    log('ig_story_posted', { id: p.id });
    return { id: p.id };
  } catch (e) {
    log('ig_story_failed', { message: String(e.message).slice(0, 300), code: e.code ?? null });
    return { failed: String(e.message) };
  } finally {
    if (up) drop(up.key);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const opt = n => {
    const i = argv.indexOf(`--${n}`);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const cfgFile = join(HOME, 'config.json');
  const site = process.env.WA_LIVE_SITE || (existsSync(cfgFile) ? JSON.parse(readFileSync(cfgFile, 'utf8')).workerUrl : null) || 'https://tourney.samadmj4.workers.dev';
  const say = (e, d = {}) => console.log(JSON.stringify({ event: e, ...d }));
  if (opt('token')) {
    const me = await saveToken(opt('token').trim());
    say('ig_token_saved', { username: me.username, account_type: me.account_type ?? null });
    if (me.account_type && me.account_type !== 'BUSINESS') say('ig_warning', { hint: 'Switch the Instagram account to a Business account: Stories publishing can refuse Creator accounts.' });
  } else if (argv.includes('--status')) {
    const t = readToken();
    if (!t) say('ig_not_set_up', { hint: 'node instagram.mjs --token <token> (README.md)' });
    else {
      const q = await call('GET', `${t.user_id}/content_publishing_limit`, { fields: 'quota_usage,config' }, t.access_token).catch(e => ({ error: e.message }));
      say('ig_status', { username: t.username, account_type: t.account_type, token_age_days: Math.round((Date.now() - Date.parse(t.refreshed_at ?? t.saved_at)) / 86_400_000), budget: budget(), quota: q.data?.[0] ?? q });
    }
  } else if (opt('post')) {
    say('ig_post', await postStory(resolve(opt('post')), { site, log: say }));
  } else {
    console.log('node instagram.mjs --token <token> | --status | --post <file.mp4>');
  }
}
