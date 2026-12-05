#!/usr/bin/env node
/**
 * Commentary clip inventory: every (text, ref) the commentary brain may ask the voice for, with its
 * clip key (docs/design/MALAYALAM_COMMENTARY.md section 4). The lines come from the brain itself
 * (src/lib/commentary: the reviewed phrasebook expanded over the tournament roster with
 * `buildRoster` + `buildInventory`), so the runtime can never ask for a clip that was not rendered.
 *
 * Roster: the live tournament through the API (teams, players, auction players, settings; the
 * TOURNEY_COOKIE header if set), or a JSON file for offline use (`--roster roster.json`, the same
 * shapes: `{ teams, players, auctionPlayers?, settings? }`). Name spellings for the voice:
 * `--spoken spoken.json` (`{ teams?, players?, orgs? }`, SpokenNames in src/lib/commentary/types.ts);
 * the same map goes into the manifest so the runtime builds the same roster.
 * `--lines lines.json` (`[{ text, ref }]`) still works for hand-made test lines.
 * `--demo`: the small demo inventory (src/lib/commentary/demoInventory.ts; names of the auction pool
 * and the teams only), for the offline demo's bundle (scripts/narration/DEMO.md).
 *
 *   node scripts/narration/inventory.ts --roster roster.json --spoken .narration/spoken.json --stats
 *   node scripts/narration/inventory.ts --tournament <id> --api https://… --spoken spoken.json > items.json
 *   node scripts/narration/inventory.ts --roster .narration/roster.demo.json --spoken scripts/narration/spoken.demo.json --demo --stats
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite';
import { clipKey, normaliseText, type SpokenNames, type VoiceRef } from '../../src/lib/commentary/types.ts';

export interface InventoryLine {
  text: string;
  ref: VoiceRef;
}

export interface InventoryItem extends InventoryLine {
  /** clipKey(voice, ref, text) */
  key: string;
}

/** The tournament as the brain's `buildRoster` reads it (API shapes, extra fields ignored). */
export interface RosterFile {
  teams: Array<{ id: string; name: string; members?: Array<{ player?: RosterPlayer | null }> }>;
  players: RosterPlayer[];
  auctionPlayers?: Array<{ starting_bid: number; player?: RosterPlayer | null }>;
  settings?: { bid_increment?: number; min_starting_bid?: number; token_budget_per_team?: number } | null;
}
interface RosterPlayer {
  id: string;
  full_name: string;
  position?: string | null;
  notes?: string | null;
}

export interface InventoryStats {
  total: number;
  byRef: Record<VoiceRef, number>;
  byKind: { generic: number; price: number; team: number; player: number };
  chars: number;
}

/** The parts of src/lib/commentary the scripts use (loaded through Vite: the app code uses `@/`). */
interface Brain {
  ML_PHRASEBOOK: { version: string; templates: unknown[] };
  buildRoster(input: Record<string, unknown>): { teams: unknown[]; players: unknown[]; prices: number[] };
  buildInventory(book: Brain['ML_PHRASEBOOK'], roster: ReturnType<Brain['buildRoster']>): Array<InventoryLine & { sources: string[] }>;
  buildDemoInventory(book: Brain['ML_PHRASEBOOK'], roster: ReturnType<Brain['buildRoster']>): Array<InventoryLine & { sources: string[] }>;
  inventoryStats(book: Brain['ML_PHRASEBOOK'], items: Array<InventoryLine & { sources: string[] }>): InventoryStats;
  validatePhrasebook(book: Brain['ML_PHRASEBOOK']): string[];
}

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
let brain: Promise<Brain> | null = null;

/** Load the commentary brain (once). */
export function loadBrain(): Promise<Brain> {
  brain ??= runnerImport<Brain>(resolve(ROOT, 'src/lib/commentary/index.ts'), {
    configFile: false,
    root: ROOT,
    logLevel: 'error',
    resolve: { alias: { '@': resolve(ROOT, 'src') } },
  }).then(r => r.module);
  return brain;
}

const REFS: readonly VoiceRef[] = ['calm', 'rising', 'peak'];

/** Lines from a JSON file (`[{ text, ref }]`); throws on a malformed entry. */
export function fromLinesFile(path: string): InventoryLine[] {
  const raw = JSON.parse(readFileSync(path, 'utf8')) as unknown;
  const list = Array.isArray(raw) ? raw : (raw as { lines?: unknown })?.lines;
  if (!Array.isArray(list)) throw new Error(`${path}: expected a JSON array of { text, ref }`);
  return list.map((l, i) => {
    const e = l as Partial<InventoryLine>;
    if (typeof e?.text !== 'string' || !e.text.trim()) throw new Error(`${path}[${i}]: text is required`);
    if (!REFS.includes(e.ref as VoiceRef)) throw new Error(`${path}[${i}]: ref must be one of ${REFS.join(', ')}`);
    return { text: e.text, ref: e.ref as VoiceRef };
  });
}

/** A spoken-names file (`{ teams?, players?, orgs? }`, each a map of string -> Malayalam spelling). */
export function readSpoken(path: string): SpokenNames {
  const raw = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`${path}: expected { teams?, players?, orgs? }`);
  const out: SpokenNames = {};
  for (const k of Object.keys(raw)) {
    if (k !== 'teams' && k !== 'players' && k !== 'orgs') throw new Error(`${path}: unknown key ${k} (teams, players, orgs)`);
    const m = raw[k];
    if (!m || typeof m !== 'object' || Array.isArray(m)) throw new Error(`${path}: ${k} must be an object`);
    const map: Record<string, string> = {};
    for (const [name, v] of Object.entries(m as Record<string, unknown>)) {
      if (typeof v !== 'string' || !v.trim()) throw new Error(`${path}: ${k}["${name}"] must be a non-empty string`);
      map[name] = normaliseText(v);
    }
    out[k] = map;
  }
  return out;
}

export function readRoster(path: string): RosterFile {
  const r = JSON.parse(readFileSync(path, 'utf8')) as RosterFile;
  if (!Array.isArray(r?.teams) || !Array.isArray(r?.players)) throw new Error(`${path}: expected { teams: [...], players: [...], auctionPlayers?, settings? }`);
  return r;
}

/** The roster from the Worker API (public reads; the cookie is sent when set, never printed). */
export async function fetchRoster(api: string, tournament: string, cookie = ''): Promise<RosterFile> {
  const headers: Record<string, string> = cookie ? { cookie } : {};
  const get = async <T>(path: string): Promise<T> => {
    const res = await fetch(`${api}${path}`, { headers });
    if (!res.ok) throw new Error(`GET ${path}: HTTP ${res.status}`);
    return (await res.json()) as T;
  };
  const id = encodeURIComponent(tournament);
  const [teams, players, auctionPlayers] = await Promise.all([
    get<RosterFile['teams']>(`/api/tournaments/${id}/teams`),
    get<RosterFile['players']>(`/api/tournaments/${id}/players`),
    get<NonNullable<RosterFile['auctionPlayers']>>(`/api/tournaments/${id}/auction-players`),
  ]);
  // Settings come with the tournament bundle, read by slug (the signed-in user's list has it).
  let settings: RosterFile['settings'] = null;
  try {
    const mine = await get<Array<{ tournament_id: string; slug: string }>>('/api/tournaments');
    const slug = mine.find(t => t.tournament_id === tournament)?.slug;
    if (slug) settings = (await get<{ settings: RosterFile['settings'] }>(`/api/tournament?slug=${encodeURIComponent(slug)}`)).settings;
  } catch {
    /* not signed in: defaults below */
  }
  return { teams, players, auctionPlayers, settings };
}

export interface InventoryOptions {
  voice: string;
  /** Hand-made lines (tests); otherwise the brain's inventory over `roster`. */
  lines?: string;
  roster?: RosterFile;
  spoken?: SpokenNames;
  /** Cap the price ladder (default: the per-team budget). */
  maxPrice?: number;
  /** The small demo inventory (demoInventory.ts): the auction pool's names only, a few variants per moment. */
  demo?: boolean;
}

/** Players the roster may name: the pool, squad members and auction rows. */
function rosterPlayers(r: RosterFile): RosterPlayer[] {
  const out = new Map<string, RosterPlayer>();
  for (const p of r.players) out.set(p.id, p);
  for (const t of r.teams) for (const m of t.members ?? []) if (m.player) out.set(m.player.id, m.player);
  for (const ap of r.auctionPlayers ?? []) if (ap.player) out.set(ap.player.id, ap.player);
  return [...out.values()];
}

/** The demo names the auction pool (they are nominated and sold); squad members are not on its roster. */
function demoPlayers(r: RosterFile): RosterPlayer[] {
  const pool = (r.auctionPlayers ?? []).map(ap => ap.player).filter((p): p is RosterPlayer => !!p);
  return pool.length ? pool : r.players;
}

/** The inventory's lines and the brain's stats for them. */
export async function loadInventory(o: InventoryOptions): Promise<{ lines: InventoryLine[]; stats: InventoryStats | null }> {
  if (o.lines) return { lines: fromLinesFile(o.lines), stats: null };
  if (!o.roster) throw new Error('a roster is needed: --tournament <id> (API) or --roster roster.json (or --lines lines.json)');
  const b = await loadBrain();
  const errors = b.validatePhrasebook(b.ML_PHRASEBOOK);
  if (errors.length) throw new Error(`phrasebook has ${errors.length} problem(s): ${errors.slice(0, 5).join('; ')}`);
  const roster = b.buildRoster({
    teams: o.roster.teams,
    players: o.demo ? demoPlayers(o.roster) : rosterPlayers(o.roster),
    settings: o.roster.settings ?? null,
    auctionPlayers: o.roster.auctionPlayers ?? [],
    maxPrice: o.maxPrice,
    spoken: o.spoken,
  });
  const items = o.demo ? b.buildDemoInventory(b.ML_PHRASEBOOK, roster) : b.buildInventory(b.ML_PHRASEBOOK, roster);
  return { lines: items.map(i => ({ text: i.text, ref: i.ref })), stats: b.inventoryStats(b.ML_PHRASEBOOK, items) };
}

/** Keys for the lines, deduplicated (same voice, ref and normalised text = one clip), input order kept. */
export async function keyed(voice: string, lines: InventoryLine[]): Promise<InventoryItem[]> {
  const out: InventoryItem[] = [];
  const seen = new Set<string>();
  for (const l of lines) {
    const key = await clipKey(voice, l.ref, l.text);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ key, text: normaliseText(l.text), ref: l.ref });
  }
  return out;
}

export async function inventory(o: InventoryOptions): Promise<InventoryItem[]> {
  return keyed(o.voice, (await loadInventory(o)).lines);
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const opt = (n: string) => {
    const i = argv.indexOf(`--${n}`);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const voice = opt('voice') ?? 'shaiju-indicf5-v1';
  const run = async () => {
    const roster = opt('roster')
      ? readRoster(opt('roster')!)
      : opt('tournament')
        ? await fetchRoster((opt('api') ?? process.env.TOURNEY_ORIGIN ?? 'http://localhost:8787').replace(/\/+$/, ''), opt('tournament')!, process.env.TOURNEY_COOKIE ?? '')
        : undefined;
    const o: InventoryOptions = {
      voice,
      lines: opt('lines'),
      roster,
      spoken: opt('spoken') ? readSpoken(opt('spoken')!) : undefined,
      maxPrice: opt('max-price') ? Number(opt('max-price')) : undefined,
      demo: argv.includes('--demo'),
    };
    const { lines, stats } = await loadInventory(o);
    if (argv.includes('--stats')) {
      console.log(JSON.stringify(stats ?? { total: lines.length }, null, 2));
      return;
    }
    console.log(JSON.stringify(await keyed(voice, lines), null, 2));
  };
  run().then(
    () => process.exit(0),
    e => {
      console.error((e as Error).message);
      process.exit(1);
    }
  );
}
