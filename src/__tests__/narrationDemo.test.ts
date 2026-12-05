import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { demoNarrationBase } from '@/lib/announcer/library/demo';
import { DEMO_DEFAULT_CREDIT, fetchSourceManifest, staticNarrationSource } from '@/lib/announcer/library/manifest';
import { ClipLibrary } from '@/lib/announcer/library/clipLibrary';
import { parseCommentaryPref } from '@/lib/announcer/library/prefs';
import {
  DEMO_GROUPS,
  DEMO_NAME_PARTS,
  DEMO_PRICE_PARTS,
  ML_PHRASEBOOK,
  buildDemoInventory,
  buildInventory,
  buildRoster,
  inventoryKey,
  inventoryStats,
  mlPriceWord,
  templateGroup,
  type ClipManifest,
  type SpokenNames,
} from '@/lib/commentary';
import { INITIAL_AUCTION_PLAYERS, INITIAL_PLAYERS, INITIAL_SETTINGS, INITIAL_TEAMS } from '@/lib/demo/seed';

const KEY = 'a'.repeat(40);
const manifest = (over: Partial<ClipManifest> = {}): ClipManifest => ({
  version: 1,
  lang: 'ml',
  voice: 'demo-fake-v1',
  enabled: false,
  credit: '',
  generatedAt: '2026-12-05T00:00:00.000Z',
  clips: [{ key: KEY, text: 'അടുത്തത്!', ref: 'rising', file: `ml/${KEY}.opus`, ms: 900 }],
  ...over,
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('demo narration source: where the offline demo reads its clip bundle', () => {
  it('only the demo backend, from the env var or the bundle found at startup', () => {
    expect(demoNarrationBase({ backend: 'cloudflare', detected: true, configured: '/x/' })).toBeNull();
    expect(demoNarrationBase({ backend: 'supabase', detected: true })).toBeNull();
    expect(demoNarrationBase({ backend: 'demo', detected: false })).toBeNull();
    expect(demoNarrationBase({ backend: 'demo', detected: true })).toBe('/narration-demo/');
    expect(demoNarrationBase({ backend: 'demo', detected: true, baseUrl: '/app' })).toBe('/app/narration-demo/');
    expect(demoNarrationBase({ backend: 'demo', configured: 'https://cdn.example/clips' })).toBe('https://cdn.example/clips/');
    expect(demoNarrationBase({ backend: 'demo', configured: 'off', detected: true })).toBeNull();
  });

  it('static source URLs: manifest.json and the manifest file paths under the base', () => {
    const s = staticNarrationSource('/narration-demo');
    expect(s.manifestUrl).toBe('/narration-demo/manifest.json');
    expect(s.clipUrl({ file: `ml/${KEY}.opus` })).toBe(`/narration-demo/ml/${KEY}.opus`);
    expect(s.forceEnabled).toBe(true);
  });

  it('a bundle manifest counts as switched on and gets a credit when it has none', async () => {
    const urls: string[] = [];
    const f = (async (u: RequestInfo | URL) => {
      urls.push(String(u));
      return json(manifest());
    }) as typeof fetch;
    const r = await fetchSourceManifest(staticNarrationSource('/narration-demo/'), f);
    expect(urls).toEqual(['/narration-demo/manifest.json']);
    expect(r.state).toBe('ready');
    if (r.state !== 'ready') return;
    expect(r.manifest.enabled).toBe(true);
    expect(r.manifest.credit).toBe(DEMO_DEFAULT_CREDIT);
    const own = await fetchSourceManifest(staticNarrationSource('/n/'), (async () => json(manifest({ credit: 'Voice: X' }))) as unknown as typeof fetch);
    expect(own.state === 'ready' && own.manifest.credit).toBe('Voice: X');
  });

  it('no bundle (404, the SPA fallback page, bad JSON, offline): missing, never an error', async () => {
    const src = staticNarrationSource('/narration-demo/');
    const cases: Array<typeof fetch> = [
      (async () => new Response('not found', { status: 404 })) as unknown as typeof fetch,
      (async () => new Response('<!doctype html><html></html>', { status: 200, headers: { 'content-type': 'text/html' } })) as unknown as typeof fetch,
      (async () => json({ hello: 'world' })) as unknown as typeof fetch,
      (async () => {
        throw new TypeError('Failed to fetch');
      }) as unknown as typeof fetch,
    ];
    for (const f of cases) expect(await fetchSourceManifest(src, f)).toEqual({ state: 'missing' });
  });

  it('the clip library loads the bundle and fetches clips from it, never from the API', async () => {
    const urls: string[] = [];
    const f = (async (u: RequestInfo | URL) => {
      const url = String(u);
      urls.push(url);
      return url.endsWith('manifest.json') ? json(manifest()) : new Response(new Uint8Array([1, 2, 3]), { status: 200 });
    }) as typeof fetch;
    const fakeBuf = { duration: 0.9, numberOfChannels: 1, length: 3, sampleRate: 24000, getChannelData: () => new Float32Array([0.5, 0.5, 0.5]) } as unknown as AudioBuffer;
    const lib = new ClipLibrary({ tournamentId: 't1', fetch: f, source: staticNarrationSource('/narration-demo/'), decode: async () => fakeBuf });
    await lib.load();
    expect(lib.enabled).toBe(true);
    expect(lib.credit).toBe(DEMO_DEFAULT_CREDIT);
    await lib.request(lib.manifest!.clips[0]);
    expect(urls).toEqual(['/narration-demo/manifest.json', `/narration-demo/ml/${KEY}.opus`]);
    expect(urls.some(u => u.includes('/api/'))).toBe(false);
  });

  it('a missing bundle leaves the library off (the engine stays on the English narrator)', async () => {
    const lib = new ClipLibrary({ tournamentId: 't1', fetch: (async () => new Response('', { status: 404 })) as unknown as typeof fetch, source: staticNarrationSource('/narration-demo/') });
    await lib.load();
    expect(lib.state).toBe('missing');
    expect(lib.enabled).toBe(false);
  });

  it('language: the stored choice wins; with none, the fallback (Malayalam when the demo has clips)', () => {
    expect(parseCommentaryPref(null).lang).toBe('en');
    expect(parseCommentaryPref(null, { lang: 'ml' }).lang).toBe('ml');
    expect(parseCommentaryPref('{"lang":"en"}', { lang: 'ml' }).lang).toBe('en');
    expect(parseCommentaryPref('garbage', { lang: 'ml' }).lang).toBe('ml');
  });
});

describe('demo inventory (sync.ts --demo) over the demo seed', () => {
  const spoken = JSON.parse(readFileSync(join(__dirname, '..', '..', 'scripts', 'narration', 'spoken.demo.json'), 'utf8')) as SpokenNames;
  const pool = INITIAL_AUCTION_PLAYERS.map(ap => INITIAL_PLAYERS.find(p => p.id === ap.player_id)!);
  const noNotes = (ps: typeof INITIAL_PLAYERS) => ps.map(p => ({ ...p, notes: null }));
  const settings = INITIAL_SETTINGS;
  const demoRoster = buildRoster({ teams: INITIAL_TEAMS, players: noNotes(pool), settings, auctionPlayers: INITIAL_AUCTION_PLAYERS, spoken });
  const items = buildDemoInventory(ML_PHRASEBOOK, demoRoster);
  const full = buildInventory(ML_PHRASEBOOK, buildRoster({ teams: INITIAL_TEAMS, players: noNotes(INITIAL_PLAYERS), settings, auctionPlayers: INITIAL_AUCTION_PLAYERS, spoken }));
  const fullKeys = new Set(full.map(i => inventoryKey(i.ref, i.text)));
  const has = (ref: string, text: string) => items.some(i => i.ref === ref && i.text === text);

  it('is small enough to render on a laptop: 60-150 clips (about 15% of the full inventory)', () => {
    expect(items.length).toBeGreaterThanOrEqual(60);
    expect(items.length).toBeLessThanOrEqual(150);
    expect(items.length).toBe(120);
    expect(full.length).toBeGreaterThan(items.length * 5);
    expect(inventoryStats(ML_PHRASEBOOK, items).byKind).toEqual({ generic: 46, price: 40, team: 18, player: 16 });
  });

  it('is a subset of the full inventory (same text, no duplicates)', () => {
    const keys = items.map(i => inventoryKey(i.ref, i.text));
    expect(new Set(keys).size).toBe(keys.length);
    for (const k of keys) expect(fullKeys.has(k), k).toBe(true);
  });

  it('names every team and every player in the auction pool, as spelt in spoken.demo.json', () => {
    for (const t of INITIAL_TEAMS) {
      expect(has('rising', `ടീം ${spoken.teams![t.id]}!`), t.name).toBe(true);
      expect(has('calm', `ടീം ${spoken.teams![t.id]}...`), t.name).toBe(true);
    }
    for (const p of pool) expect(has('rising', `${spoken.players![p.id]}!`), p.full_name).toBe(true);
    // Squad members are never nominated: no clips for them.
    const member = INITIAL_PLAYERS.find(p => p.registration_status !== 'auction_pool')!;
    expect(items.some(i => i.text.includes(spoken.players![member.id]))).toBe(false);
  });

  it('calls every price a demo lot reaches (50-250 rising, openings calm, the top at peak)', () => {
    for (let p = 50; p <= 250; p += 10) expect(has('rising', `${mlPriceWord(p)}!`), String(p)).toBe(true);
    expect(has('rising', `${mlPriceWord(260)}!`)).toBe(false);
    for (const p of [50, 60, 70, 120]) expect(has('calm', `${mlPriceWord(p)}...`), String(p)).toBe(true);
    expect(has('peak', `${mlPriceWord(150)}!`)).toBe(true);
    expect(has('peak', `${mlPriceWord(140)}!`)).toBe(false);
  });

  it('covers the core moments and only phrasebook groups that exist', () => {
    const groups = new Set(ML_PHRASEBOOK.templates.map(t => templateGroup(t.id)));
    for (const g of Object.keys(DEMO_GROUPS)) expect(groups.has(g), g).toBe(true);
    for (const id of [...DEMO_NAME_PARTS, ...Object.keys(DEMO_PRICE_PARTS)]) expect(groups.has(id), id).toBe(true);
    const sources = new Set(items.flatMap(i => i.sources.map(templateGroup)));
    for (const g of ['nominate.intro.calm', 'bid.first.calm', 'bid.raise.calm', 'countdown.once.calm', 'countdown.twice.calm', 'sold.hammer.calm', 'sold.team', 'unsold.lead']) {
      expect(sources.has(g), g).toBe(true);
    }
  });

  it('spoken.demo.json spells every demo team and player in Malayalam script', () => {
    for (const t of INITIAL_TEAMS) expect(spoken.teams?.[t.id], t.name).toMatch(/^[ഀ-ൿ ]+$/);
    for (const p of INITIAL_PLAYERS) expect(spoken.players?.[p.id], p.full_name).toMatch(/^[ഀ-ൿ ]+$/);
    expect(Object.keys(spoken.players!)).toHaveLength(INITIAL_PLAYERS.length);
  });
});
