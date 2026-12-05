#!/usr/bin/env node
/**
 * Sync a tournament's Malayalam commentary clips (docs/design/MALAYALAM_COMMENTARY.md section 4):
 * inventory -> diff against the stored manifest -> render the missing lines -> upload the clips ->
 * upload the new manifest. See scripts/narration/README.md.
 *
 *   TOURNEY_COOKIE='<Cookie header of a signed-in owner / co-admin>' \
 *   node scripts/narration/sync.ts --tournament <id> --spoken spoken.json --refs refs.json \
 *     [--roster roster.json | --lines lines.json] [--max-price N] [--demo] \
 *     [--voice shaiju-indicf5-v1] [--api https://tourney.example] [--out .narration/<id>] \
 *     [--renderer space|local|fake|none] [--python "<command>"] [--limit N] [--prune] [--dry-run]
 *
 *   node scripts/narration/sync.ts --tournament <id> --roster roster.json --spoken spoken.json \
 *     --refs refs.json --emit-jobs .narration/colab        # jobs.json + refs for Colab, no upload
 *
 * The lines are the commentary brain's inventory (scripts/narration/inventory.ts): the phrasebook
 * expanded over the tournament roster (from the API, or --roster for offline use) with the name
 * spellings in --spoken, which also go into the manifest (`spoken`) so the big screen builds the
 * same roster. --lines replaces the inventory with hand-made test lines.
 *
 * --renderer space (default)  scripts/narration/render_indicf5.py against the IndicF5 Hugging Face
 *                             Space, run with `uv run --python 3.11 --with gradio_client python`
 * --renderer local            the same script with the model in-process (`python3`; a GPU machine)
 * --renderer fake             placeholder clips (macOS `say` or a tone), to test the pipeline
 * --renderer none             render nothing: use what is in --out (e.g. unzipped from Colab)
 * Every run writes <out>/jobs.json (the lines still missing locally) for Colab.
 *
 * --demo        the small demo inventory (src/lib/commentary/demoInventory.ts, about 120 clips for
 *               the demo seed) instead of the full one; with --bundle, for the offline demo page
 *               (scripts/narration/DEMO.md)
 * --credit <t>  the stage credit written into a --bundle manifest (the server keeps its own on sync)
 *
 * Auth: TOURNEY_COOKIE is sent as the Cookie header (copy it from a signed-in browser's request to
 * /api/auth/me). It is never printed. The owner's enabled switch and credit are kept by the server.
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ClipEntry, ClipManifest, SpokenNames } from '../../src/lib/commentary/types.ts';
import { fetchRoster, inventory, readRoster, readSpoken, type InventoryItem, type RosterFile } from './inventory.ts';

const HERE = dirname(fileURLToPath(import.meta.url));

export interface SyncOptions {
  api: string;
  tournament: string;
  voice: string;
  lines?: string;
  /** Roster for the inventory (from the API or --roster). */
  roster?: RosterFile;
  /** Name spellings the clips are rendered with (also written into the manifest). */
  spoken?: SpokenNames;
  maxPrice?: number;
  /** The small demo inventory (inventory.ts `demo`). */
  demo?: boolean;
  /** Stage credit for a --bundle manifest. */
  credit?: string;
  refs?: string;
  out: string;
  renderer: 'space' | 'local' | 'fake' | 'none';
  python?: string;
  limit?: number;
  prune?: boolean;
  dryRun?: boolean;
  cookie: string;
  log?: (m: string) => void;
}

interface Rendered {
  file: string;
  ms: number;
}

async function call(o: SyncOptions, method: string, path: string, body?: BodyInit, type?: string): Promise<{ status: number; json: unknown }> {
  const headers: Record<string, string> = { cookie: o.cookie };
  if (type) headers['content-type'] = type;
  let res: Response | null = null;
  for (let attempt = 1; !res; attempt++) {
    try {
      res = await fetch(`${o.api}${path}`, { method, headers, body });
    } catch (e) {
      // Network hiccup (reset, timeout): every call here is idempotent, so retry a few times.
      if (attempt >= 4) throw new Error(`${method} ${path}: ${(e as Error).message} (${String((e as { cause?: unknown }).cause ?? '')})`);
      console.error(`  retry ${method} ${path.replace(/\/clips\/.*/, '/clips/…')}: ${(e as Error).message} ${String((e as { cause?: unknown }).cause ?? '')}`);
      await new Promise(r => setTimeout(r, 500 * attempt));
    }
  }
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text.slice(0, 200);
  }
  return { status: res.status, json };
}

const fail = (what: string, r: { status: number; json: unknown }) => new Error(`${what}: HTTP ${r.status} ${JSON.stringify(r.json).slice(0, 400)}`);

function readResults(out: string): Record<string, Rendered> {
  const p = join(out, 'results.json');
  if (!existsSync(p)) return {};
  return JSON.parse(readFileSync(p, 'utf8')) as Record<string, Rendered>;
}

function renderCommand(o: SyncOptions): string[] {
  if (o.python) return o.python.split(/\s+/).filter(Boolean);
  if (o.renderer === 'space') return ['uv', 'run', '--no-project', '--python', '3.11', '--with', 'gradio_client', 'python'];
  return ['python3'];
}

/** Run render_indicf5.py for the jobs (inherits stdio: its progress is the user's progress bar). */
function render(o: SyncOptions, jobsPath: string): void {
  const [cmd, ...pre] = renderCommand(o);
  const args = [...pre, join(HERE, 'render_indicf5.py'), '--backend', o.renderer, '--jobs', jobsPath, '--out', o.out];
  if (o.refs) args.push('--refs', o.refs);
  if (o.limit) args.push('--limit', String(o.limit));
  const r = spawnSync(cmd, args, { stdio: 'inherit' });
  if (r.error) throw new Error(`renderer: ${r.error.message}`);
  // 3 = Space quota exhausted, 4 = some lines failed: upload what was rendered, report the rest.
  if (r.status !== 0 && r.status !== 3 && r.status !== 4) throw new Error(`renderer exited with ${r.status}`);
}

async function mapLimit<T>(items: T[], n: number, fn: (t: T) => Promise<void>): Promise<void> {
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) await fn(items[i++]);
    }),
  );
}

export interface SyncResult {
  inventory: number;
  remote: number;
  rendered: number;
  uploaded: number;
  skippedUpload: number;
  missing: number;
  manifestClips: number;
}

const inventoryOf = (o: Pick<SyncOptions, 'voice' | 'lines' | 'roster' | 'spoken' | 'maxPrice' | 'demo'>) =>
  inventory({ voice: o.voice, lines: o.lines, roster: o.roster, spoken: o.spoken, maxPrice: o.maxPrice, demo: o.demo });

export interface EmitJobsResult {
  inventory: number;
  /** Lines in jobs.json (not stored remotely, not rendered locally). */
  jobs: number;
  dir: string;
}

/**
 * Colab hand-off without uploading: write <dir>/jobs.json (`[{ key, text, ref }]`, the lines still
 * missing: not in the stored manifest when a cookie is set, not already rendered in --out) and copy
 * refs.json with its recordings into <dir> (paths kept relative), ready to upload to the notebook.
 */
export async function emitJobs(o: SyncOptions & { dir: string }): Promise<EmitJobsResult> {
  const log = o.log ?? ((m: string) => console.log(m));
  const items = await inventoryOf(o);
  let stored = new Set<string>();
  if (o.cookie) {
    const got = await call(o, 'GET', `/api/admin/narration/${encodeURIComponent(o.tournament)}/manifest`);
    if (got.status !== 200) throw fail('read manifest', got);
    const remote = (got.json as { manifest: ClipManifest | null }).manifest;
    if (remote && remote.voice === o.voice) stored = new Set(remote.clips.map(c => c.key));
  }
  const results = readResults(o.out);
  const jobs = items.filter(it => !stored.has(it.key) && !(results[it.key] && existsSync(join(o.out, results[it.key].file))));
  mkdirSync(o.dir, { recursive: true });
  writeFileSync(join(o.dir, 'jobs.json'), JSON.stringify(jobs.map(({ key, text, ref }) => ({ key, text, ref })), null, 1));
  if (o.refs) {
    const refs = JSON.parse(readFileSync(o.refs, 'utf8')) as Record<string, { audio: string; text: string }>;
    for (const r of Object.values(refs)) {
      const from = resolve(dirname(o.refs), r.audio);
      if (!existsSync(from)) throw new Error(`reference recording not found: ${from}`);
      const to = join(o.dir, r.audio);
      mkdirSync(dirname(to), { recursive: true });
      copyFileSync(from, to);
    }
    writeFileSync(join(o.dir, 'refs.json'), JSON.stringify(refs, null, 1));
  }
  copyFileSync(join(HERE, 'render_indicf5.py'), join(o.dir, 'render_indicf5.py'));
  log(`inventory ${items.length} clip(s); ${jobs.length} to render -> ${join(o.dir, 'jobs.json')}${o.refs ? ' (+ refs.json and recordings)' : ' (no --refs: add refs.json yourself)'}`);
  return { inventory: items.length, jobs: jobs.length, dir: o.dir };
}

export async function sync(o: SyncOptions): Promise<SyncResult> {
  const log = o.log ?? ((m: string) => console.log(m));
  const items = await inventoryOf(o);
  const base = `/api/admin/narration/${encodeURIComponent(o.tournament)}`;

  const got = await call(o, 'GET', `${base}/manifest`);
  if (got.status !== 200) throw fail('read manifest', got);
  const remote = (got.json as { manifest: ClipManifest | null }).manifest;
  const remoteEntries = new Map<string, ClipEntry>(remote && remote.voice === o.voice ? remote.clips.map(c => [c.key, c]) : []);
  const missingRemote = items.filter(it => !remoteEntries.has(it.key));
  log(`inventory ${items.length} clip(s); stored ${remoteEntries.size} for voice ${o.voice}${remote && remote.voice !== o.voice ? ` (stored voice ${remote.voice} is replaced)` : ''}; missing ${missingRemote.length}`);

  mkdirSync(o.out, { recursive: true });
  let results = readResults(o.out);
  const needRender = missingRemote.filter(it => !(results[it.key] && existsSync(join(o.out, results[it.key].file))));
  const jobsPath = join(o.out, 'jobs.json');
  writeFileSync(jobsPath, JSON.stringify(needRender.map(({ key, text, ref }) => ({ key, text, ref })), null, 1));
  log(`${needRender.length} line(s) to render (${jobsPath})`);
  if (o.dryRun) {
    for (const it of needRender.slice(0, 20)) log(`  ${it.ref.padEnd(6)} ${it.key.slice(0, 10)} ${it.text}`);
    return { inventory: items.length, remote: remoteEntries.size, rendered: 0, uploaded: 0, skippedUpload: 0, missing: needRender.length, manifestClips: 0 };
  }

  let rendered = 0;
  if (needRender.length && o.renderer !== 'none') {
    const before = Object.keys(results).length;
    render(o, jobsPath);
    results = readResults(o.out);
    rendered = Object.keys(results).length - before;
  }

  // Upload every missing clip that exists locally (the server skips ones it already has).
  const toUpload = missingRemote.filter(it => results[it.key] && existsSync(join(o.out, results[it.key].file)));
  let uploaded = 0;
  let skippedUpload = 0;
  await mapLimit(toUpload, 4, async it => {
    const file = results[it.key].file;
    const ext = file.endsWith('.mp3') ? 'mp3' : 'opus';
    const bytes = readFileSync(join(o.out, file));
    const r = await call(o, 'PUT', `${base}/clips/${it.key}.${ext}`, bytes, ext === 'mp3' ? 'audio/mpeg' : 'audio/ogg');
    if (r.status === 201) uploaded++;
    else if (r.status === 200) skippedUpload++;
    else throw fail(`upload ${it.key}.${ext}`, r);
  });
  log(`uploaded ${uploaded} clip(s)${skippedUpload ? `, ${skippedUpload} already stored` : ''}`);

  const clips: ClipEntry[] = [];
  let missing = 0;
  for (const it of items) {
    const prev = remoteEntries.get(it.key);
    const local = results[it.key];
    if (prev) clips.push(prev);
    else if (local && existsSync(join(o.out, local.file))) clips.push(entryOf(it, local));
    else missing++;
  }
  const manifest: ClipManifest = {
    version: 1,
    lang: 'ml',
    voice: o.voice,
    enabled: remote?.enabled ?? false,
    credit: remote?.credit ?? '',
    generatedAt: new Date().toISOString(),
    clips,
    // The spellings the clips were rendered with: the big screen builds its roster from them.
    ...(o.spoken ? { spoken: o.spoken } : remote?.spoken ? { spoken: remote.spoken } : {}),
  };
  const put = await call(o, 'PUT', `${base}/manifest${o.prune ? '?prune=1' : ''}`, JSON.stringify(manifest), 'application/json');
  if (put.status !== 200) throw fail('upload manifest', put);
  const s = put.json as { clips: number; enabled: boolean; pruned?: number };
  log(`manifest: ${s.clips} clip(s), ${s.enabled ? 'ON' : 'off (switch it on in Settings > Malayalam commentary)'}${s.pruned ? `, pruned ${s.pruned}` : ''}`);
  if (missing) log(`${missing} line(s) still missing (render failed or quota): run again to continue.`);
  return { inventory: items.length, remote: remoteEntries.size, rendered, uploaded, skippedUpload, missing, manifestClips: s.clips };
}

/**
 * Offline: render what is missing in --out, then write an upload bundle (--bundle <dir>): the
 * clips as ml/<key>.<ext> and manifest.json. The owner uploads the folder from the admin
 * (Settings > Malayalam commentary > Upload clip library), signed in as themselves: no cookie
 * ever leaves the browser.
 */
export async function bundle(o: SyncOptions & { dir: string }): Promise<{ inventory: number; rendered: number; clips: number; missing: number; dir: string }> {
  const log = o.log ?? ((m: string) => console.log(m));
  const items = await inventoryOf(o);
  mkdirSync(o.out, { recursive: true });
  let results = readResults(o.out);
  const needRender = items.filter(it => !(results[it.key] && existsSync(join(o.out, results[it.key].file))));
  const jobsPath = join(o.out, 'jobs.json');
  writeFileSync(jobsPath, JSON.stringify(needRender.map(({ key, text, ref }) => ({ key, text, ref })), null, 1));
  log(`inventory ${items.length} clip(s); ${needRender.length} to render (${jobsPath})`);
  let rendered = 0;
  if (needRender.length && o.renderer !== 'none' && !o.dryRun) {
    const before = Object.keys(results).length;
    render(o, jobsPath);
    results = readResults(o.out);
    rendered = Object.keys(results).length - before;
  }
  mkdirSync(join(o.dir, 'ml'), { recursive: true });
  const clips: ClipEntry[] = [];
  let missing = 0;
  for (const it of items) {
    const local = results[it.key];
    if (!local || !existsSync(join(o.out, local.file))) {
      missing++;
      continue;
    }
    const entry = entryOf(it, local);
    copyFileSync(join(o.out, local.file), join(o.dir, entry.file));
    clips.push(entry);
  }
  const manifest: ClipManifest = {
    version: 1,
    lang: 'ml',
    voice: o.voice,
    enabled: false,
    credit: o.credit?.trim() ?? '',
    generatedAt: new Date().toISOString(),
    clips,
    ...(o.spoken ? { spoken: o.spoken } : {}),
  };
  writeFileSync(join(o.dir, 'manifest.json'), JSON.stringify(manifest));
  log(`bundle: ${clips.length} clip(s) + manifest.json in ${o.dir}${missing ? `; ${missing} line(s) not rendered yet (run again to continue)` : ''}`);
  return { inventory: items.length, rendered, clips: clips.length, missing, dir: o.dir };
}

const entryOf = (it: InventoryItem, r: Rendered): ClipEntry => ({
  key: it.key,
  text: it.text,
  ref: it.ref,
  file: `ml/${it.key}.${r.file.endsWith('.mp3') ? 'mp3' : 'opus'}`,
  ms: Math.max(1, Math.round(r.ms)),
});

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const opt = (n: string) => {
    const i = argv.indexOf(`--${n}`);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const flag = (n: string) => argv.includes(`--${n}`);
  const tournament = opt('tournament');
  const cookie = process.env.TOURNEY_COOKIE ?? '';
  const emitDir = opt('emit-jobs');
  const bundleDir = opt('bundle');
  // Emitting jobs or a bundle from a roster file works offline; everything else talks to the Worker as an owner.
  const offline = !!(emitDir || bundleDir) && (!!opt('roster') || !!opt('lines'));
  if (!tournament || (!cookie && !offline && !flag('help'))) {
    console.error(
      'usage: TOURNEY_COOKIE=... node scripts/narration/sync.ts --tournament <id> [--roster roster.json | --lines lines.json] [--spoken spoken.json] --refs refs.json [--renderer space|local|fake|none] [--api <origin>] [--voice <id>] [--out <dir>] [--max-price N] [--limit N] [--prune] [--dry-run]\n' +
        '       node scripts/narration/sync.ts --tournament <id> --roster roster.json [--spoken spoken.json] [--refs refs.json] --emit-jobs <dir>\n' +
        '       node scripts/narration/sync.ts --tournament <id> --roster roster.json [--spoken spoken.json] --refs refs.json --renderer local --bundle <dir> [--demo] [--credit <text>]'
    );
    if (!cookie && !offline) console.error('TOURNEY_COOKIE is not set (the Cookie header of a signed-in owner / co-admin).');
    process.exit(2);
  }
  const renderer = (opt('renderer') ?? 'space') as SyncOptions['renderer'];
  if (!['space', 'local', 'fake', 'none'].includes(renderer)) {
    console.error('--renderer must be space, local, fake or none');
    process.exit(2);
  }
  const api = (opt('api') ?? process.env.TOURNEY_ORIGIN ?? 'http://localhost:8787').replace(/\/+$/, '');
  const main = async () => {
    const roster = opt('lines') ? undefined : opt('roster') ? readRoster(resolve(opt('roster')!)) : await fetchRoster(api, tournament, cookie);
    const o: SyncOptions = {
      api,
      tournament,
      voice: opt('voice') ?? 'shaiju-indicf5-v1',
      lines: opt('lines'),
      roster,
      spoken: opt('spoken') ? readSpoken(resolve(opt('spoken')!)) : undefined,
      maxPrice: opt('max-price') ? Number(opt('max-price')) : undefined,
      demo: flag('demo'),
      credit: opt('credit'),
      refs: opt('refs') ? resolve(opt('refs')!) : undefined,
      out: resolve(opt('out') ?? join('.narration', tournament)),
      renderer,
      python: opt('python'),
      limit: opt('limit') ? Number(opt('limit')) : undefined,
      prune: flag('prune'),
      dryRun: flag('dry-run'),
      cookie,
    };
    if (emitDir) await emitJobs({ ...o, dir: resolve(emitDir) });
    else if (bundleDir) await bundle({ ...o, dir: resolve(bundleDir) });
    else await sync(o);
  };
  main().then(
    () => process.exit(0),
    e => {
      console.error((e as Error).message);
      process.exit(1);
    }
  );
}
