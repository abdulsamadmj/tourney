/**
 * Link preview images (docs/design/LINK_PREVIEWS.md WP2): the shared contract (src/lib/og/contract.ts:
 * sniffing and dimensions, the stored entries, `?v=` matching, the wrapped summary) and the input
 * hash / staleness decision of the auto-refresh (src/lib/og/inputs.ts).
 */
import { describe, expect, it } from 'vitest';
import {
  OG_SUMMARY_MAX,
  ogEntryOf,
  ogImagePath,
  ogMapOf,
  ogOfSettings,
  parseOgSummary,
  sniffOgImage,
  versionMatches,
} from '../lib/og/contract';
import {
  OG_MIN_INTERVAL_MS,
  auctionStateOf,
  hash16,
  ogCardDataOf,
  ogInputsHash,
  ogInputsHashes,
  ogKindApplies,
  ogRetryDelay,
  staleOgKinds,
  wrappedSummaryOf,
  type OgSourceInput,
} from '../lib/og/inputs';
import { mergeOg } from '../features/og/refresh';
import { SAMPLE_WRAPPED } from '../features/auction/wrapped/sample';

const pngHeader = (w: number, h: number) => {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, w);
  new DataView(b.buffer).setUint32(20, h);
  return b;
};

/** SOI, APP0 (16 bytes), DQT stub, SOF2 (progressive) with the size. */
const jpegHeader = (w: number, h: number, sof = 0xc2) =>
  new Uint8Array([
    0xff, 0xd8,
    0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
    0xff, 0xdb, 0x00, 0x04, 0x00, 0x00,
    0xff, 0xff, // fill byte
    sof, 0x00, 0x11, 0x08, h >> 8, h & 0xff, w >> 8, w & 0xff, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
  ]);

describe('sniffOgImage', () => {
  it('reads PNG IHDR and JPEG SOF dimensions', () => {
    expect(sniffOgImage(pngHeader(1200, 630))).toEqual({ type: 'png', width: 1200, height: 630 });
    expect(sniffOgImage(jpegHeader(1200, 630))).toEqual({ type: 'jpeg', width: 1200, height: 630 });
    expect(sniffOgImage(jpegHeader(800, 418, 0xc0))).toEqual({ type: 'jpeg', width: 800, height: 418 });
  });

  it('refuses other formats and truncated headers', () => {
    expect(sniffOgImage(new TextEncoder().encode('GIF89a......................'))).toBeNull();
    expect(sniffOgImage(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull();
    expect(sniffOgImage(pngHeader(1200, 630).slice(0, 20))).toBeNull();
    expect(sniffOgImage(jpegHeader(1200, 630).slice(0, 30))).toBeNull();
    // DHT (c4) is not a frame header
    expect(sniffOgImage(new Uint8Array([0xff, 0xd8, 0xff, 0xc4, 0x00, 0x04, 0x00, 0x00, 0xff, 0xd9]))).toBeNull();
  });
});

describe('stored entries', () => {
  const hash = 'a'.repeat(40);
  it('keeps valid entries, drops malformed ones', () => {
    expect(ogEntryOf({ hash, inputs: '0123456789abcdef', at: '2026-12-06T00:00:00Z', type: 'jpeg', summary: 'x' })).toEqual({
      hash,
      inputs: '0123456789abcdef',
      at: '2026-12-06T00:00:00Z',
      type: 'jpeg',
      summary: 'x',
    });
    expect(ogEntryOf({ hash: 'nope', inputs: '0123456789abcdef' })).toBeNull();
    expect(ogEntryOf({ hash, inputs: { summary: 'object' } })).toBeNull();
    const map = ogMapOf({ tournament: { hash, inputs: 'abcdef12' }, wrapped: 'junk', bogus: { hash, inputs: 'abcdef12' } });
    expect(Object.keys(map)).toEqual(['tournament']);
    expect(map.tournament?.type).toBe('png');
    expect(ogOfSettings({ extra_settings: { theme: 'solari', og: { replay: { hash, inputs: 'abcdef12', at: 'x' } } } }).replay?.hash).toBe(hash);
    expect(ogOfSettings(null)).toEqual({});
  });

  it('builds the image path and matches ?v=', () => {
    expect(ogImagePath('alpha-cup', 'wrapped', { hash })).toBe(`/og/t/alpha-cup/wrapped.png?v=${hash}`);
    expect(ogImagePath('alpha-cup', 'auction', null)).toBe('/og/t/alpha-cup/auction.png?v=0');
    expect(versionMatches(hash, hash)).toBe(true);
    expect(versionMatches(hash.slice(0, 12), hash)).toBe(true);
    expect(versionMatches('aaaa', hash)).toBe(false);
    expect(versionMatches('0', hash)).toBe(false);
    expect(versionMatches(null, hash)).toBe(false);
    expect(versionMatches('b'.repeat(40), hash)).toBe(false);
  });

  it('cleans and limits the wrapped summary', () => {
    expect(parseOgSummary('  Rahul  to\nSwitch FC  ')).toBe('Rahul to Switch FC');
    expect(parseOgSummary('')).toBeNull();
    expect(parseOgSummary(undefined)).toBeNull();
    expect(parseOgSummary('x'.repeat(OG_SUMMARY_MAX))).toBe('x'.repeat(OG_SUMMARY_MAX));
    expect(parseOgSummary('x'.repeat(OG_SUMMARY_MAX + 1))).toEqual({ error: expect.any(String) });
  });

  it('merges entries by upload time', () => {
    const a = { tournament: { hash, inputs: '11111111', at: '2026-12-06T10:00:00Z', type: 'png' as const } };
    const b = { tournament: { hash, inputs: '22222222', at: '2026-12-06T11:00:00Z', type: 'png' as const } };
    expect(mergeOg(a, b).tournament?.inputs).toBe('22222222');
    expect(mergeOg(b, a).tournament?.inputs).toBe('22222222');
    expect(mergeOg({}, a)).toEqual(a);
  });
});

const source = (over: Partial<OgSourceInput> = {}): OgSourceInput => ({
  tournament: { name: 'Malabar Sevens Cup', slug: 'malabar', logo_url: '/media/logo.png', tournament_date: '2026-12-05', venue_name: 'Turf Arena' },
  theme: 'solari',
  teams: [
    { id: 't1', name: 'Kochi Tuskers', logo_url: null, primary_color: '#f59e0b', secondary_color: '#1e1b4b', status: 'active' },
    { id: 't2', name: 'Calicut Cobras', logo_url: '/media/c.png', primary_color: '#dc2626', secondary_color: '#111827', status: 'active' },
  ],
  auction: { status: 'completed', phase: 'done' },
  wrapped: { ...SAMPLE_WRAPPED, finished: true },
  ...over,
});

describe('input hash', () => {
  it('is stable and 16 hex chars', () => {
    expect(hash16('abc')).toMatch(/^[0-9a-f]{16}$/);
    expect(hash16('abc')).toBe(hash16('abc'));
    expect(hash16('abc')).not.toBe(hash16('abd'));
    const d = ogCardDataOf(source());
    expect(ogInputsHash('tournament', d)).toBe(ogInputsHash('tournament', ogCardDataOf(source())));
    // kinds never share a hash
    expect(new Set(Object.values(ogInputsHashes(d))).size).toBe(4);
  });

  it('changes with what each card shows, and only that', () => {
    const base = ogInputsHashes(ogCardDataOf(source()));
    const renamed = ogInputsHashes(ogCardDataOf(source({ tournament: { ...source().tournament, name: 'New Name' } })));
    for (const k of ['tournament', 'auction', 'wrapped', 'replay'] as const) expect(renamed[k]).not.toBe(base[k]);
    const themed = ogInputsHashes(ogCardDataOf(source({ theme: 'tinker' })));
    expect(themed.tournament).not.toBe(base.tournament);
    // a team's colour: the auction card shows badges, the tournament card only the count
    const recoloured = source();
    recoloured.teams[0] = { ...recoloured.teams[0], primary_color: '#000000' };
    const rc = ogInputsHashes(ogCardDataOf(recoloured));
    expect(rc.auction).not.toBe(base.auction);
    expect(rc.tournament).toBe(base.tournament);
    // one more team: the count changes
    const more = source();
    more.teams.push({ id: 't3', name: 'Thrissur Thunder', logo_url: null, primary_color: null, secondary_color: null, status: 'active' });
    expect(ogInputsHashes(ogCardDataOf(more)).tournament).not.toBe(base.tournament);
    // the auction going live changes the auction card, not the tournament card
    const live = ogInputsHashes(ogCardDataOf(source({ auction: { status: 'active' }, wrapped: null })));
    const before = ogInputsHashes(ogCardDataOf(source({ auction: { status: 'pending' }, wrapped: null })));
    expect(live.auction).not.toBe(before.auction);
    expect(live.tournament).toBe(before.tournament);
    // wrapped: a new top signing
    const w2 = { ...SAMPLE_WRAPPED, finished: true, topSigning: { ...SAMPLE_WRAPPED.topSigning!, price: 999 } };
    const ws = ogInputsHashes(ogCardDataOf(source({ wrapped: w2 })));
    expect(ws.wrapped).not.toBe(base.wrapped);
    expect(ws.tournament).toBe(base.tournament);
  });

  it('auction state', () => {
    expect(auctionStateOf(null)).toBe('before');
    expect(auctionStateOf({ status: 'pending' })).toBe('before');
    expect(auctionStateOf({ status: 'active' })).toBe('live');
    expect(auctionStateOf({ status: 'paused' })).toBe('live');
    expect(auctionStateOf({ status: 'completed' })).toBe('after');
    expect(auctionStateOf({ status: 'active', phase: 'done' })).toBe('after');
  });
});

describe('staleness', () => {
  const d = ogCardDataOf(source());
  const hashes = ogInputsHashes(d);
  const entry = (inputs: string) => ({ hash: 'a'.repeat(40), inputs, at: '2026-12-06T00:00:00Z', type: 'png' as const });
  const now = 1_000_000_000;

  it('missing or different inputs are stale; matching ones are not', () => {
    expect(staleOgKinds(d, {}, {}, now)).toEqual(['tournament', 'auction', 'wrapped', 'replay']);
    const stored = { tournament: entry(hashes.tournament), auction: entry('ffffffff'), wrapped: entry(hashes.wrapped) };
    expect(staleOgKinds(d, stored, {}, now)).toEqual(['auction', 'replay']);
  });

  it('never more than once per kind per minute, unless forced', () => {
    const tried = { auction: now - 10_000, replay: now - OG_MIN_INTERVAL_MS };
    expect(staleOgKinds(d, {}, tried, now)).toEqual(['tournament', 'wrapped', 'replay']);
    expect(staleOgKinds(d, {}, tried, now, { force: true })).toEqual(['tournament', 'auction', 'wrapped', 'replay']);
    const upToDate = Object.fromEntries(Object.entries(hashes).map(([k, h]) => [k, entry(h)]));
    expect(staleOgKinds(d, upToDate, {}, now)).toEqual([]);
    expect(staleOgKinds(d, upToDate, {}, now, { force: true })).toHaveLength(4);
  });

  it('a change held back by the minute rule is retried when the minute is up', () => {
    const upToDate = Object.fromEntries(Object.entries(hashes).map(([k, h]) => [k, entry(h)]));
    expect(ogRetryDelay(d, upToDate, { tournament: now - 1000 }, now)).toBeNull();
    const changed = { ...upToDate, tournament: entry('ffffffff'), auction: entry('eeeeeeee') };
    expect(ogRetryDelay(d, changed, { tournament: now - 20_000, auction: now - 50_000 }, now)).toBe(10_000);
    // not held back (never tried): drawn now, no retry needed
    expect(ogRetryDelay(d, changed, {}, now)).toBeNull();
  });

  it('wrapped and replay wait for the auction', () => {
    const empty = ogCardDataOf(source({ auction: { status: 'pending' }, wrapped: null }));
    expect(ogKindApplies('wrapped', empty)).toBe(false);
    expect(ogKindApplies('replay', empty)).toBe(false);
    expect(staleOgKinds(empty, {}, {}, now, { force: true })).toEqual(['tournament', 'auction']);
  });
});

describe('wrapped summary', () => {
  it('top signing and biggest spender in one line', () => {
    const w = { ...SAMPLE_WRAPPED, topSigning: { ...SAMPLE_WRAPPED.topSigning!, player: { ...SAMPLE_WRAPPED.topSigning!.player, name: 'Rahul Raj K' }, team: { ...SAMPLE_WRAPPED.topSigning!.team, name: 'Switch FC' }, price: 540 }, biggestSpender: { ...SAMPLE_WRAPPED.biggestSpender!, team: { ...SAMPLE_WRAPPED.biggestSpender!.team, name: 'Switch FC' }, spent: 940 } };
    expect(wrappedSummaryOf(w)).toBe('Rahul Raj K to Switch FC for 540 · Switch FC spent 940');
    expect(wrappedSummaryOf(null)).toBeNull();
    expect(wrappedSummaryOf({ ...w, topSigning: null })).toBeNull();
    const long = { ...w, topSigning: { ...w.topSigning, player: { ...w.topSigning.player, name: 'N'.repeat(300) } } };
    expect([...wrappedSummaryOf(long)!].length).toBeLessThanOrEqual(OG_SUMMARY_MAX);
  });
});
