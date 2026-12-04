import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ML_PHRASEBOOK,
  buildInventory,
  inventoryKey,
  inventoryKeys,
  lotFixtureToScript,
  mlPriceWord,
  previewAuction,
  type AuctionScript,
  type LotFixtureLike,
  type PreviewResult,
} from '@/lib/commentary';

/**
 * Text-only replay of the Malayalam commentary (IntensityTracker + StoryEngine + Director + the
 * narrator's speech queue on a fake clock). The timelines are file snapshots the owner can read:
 *   __snapshots__/commentaryReplay.lots.txt          (the English narrator's nine lot fixtures)
 *   __snapshots__/commentaryReplay.whole-auction.txt (9 teams, 32 lots, the randomiser)
 * When the copy or the tuning changes on purpose: `npx vitest run -u src/__tests__/commentaryReplay.test.ts`.
 */

const LOTS_DIR = join(__dirname, 'fixtures', 'lots');
const lotFixtures: LotFixtureLike[] = readdirSync(LOTS_DIR)
  .filter(f => f.endsWith('.json'))
  .sort()
  .map(f => JSON.parse(readFileSync(join(LOTS_DIR, f), 'utf8')) as LotFixtureLike);
const whole = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'auction', 'whole-auction.json'), 'utf8')) as AuctionScript;

const runs = new Map<string, PreviewResult>();
for (const f of lotFixtures) runs.set(f.name, previewAuction(lotFixtureToScript(f)));
runs.set(whole.name, previewAuction(whole));
const W = runs.get('whole-auction')!;

describe('commentary replay: timelines', () => {
  it('lot fixtures timeline', async () => {
    const text = lotFixtures.map(f => runs.get(f.name)!.timeline).join('\n\n') + '\n';
    await expect(text).toMatchFileSnapshot('./__snapshots__/commentaryReplay.lots.txt');
  });

  it('whole-auction timeline', async () => {
    await expect(W.timeline + '\n').toMatchFileSnapshot('./__snapshots__/commentaryReplay.whole-auction.txt');
  });

  it('is deterministic', () => {
    expect(previewAuction(whole).timeline).toBe(W.timeline);
  });
});

describe.each([...runs.keys()])('commentary replay invariants: %s', name => {
  const r = runs.get(name)!;

  it('every part the director produced is in the inventory the voice pipeline renders', () => {
    const inv = inventoryKeys(buildInventory(ML_PHRASEBOOK, r.roster));
    const missing = r.directed.flatMap(l => l.parts.filter(p => !inv.has(inventoryKey(p.ref, p.text))).map(p => `${p.ref}|${p.text}`));
    expect(missing).toEqual([]);
  });

  it('every spoken bid line starts within 950 ms of its bid and calls the current price', () => {
    for (const s of r.spoken.filter(x => x.kind === 'bid')) {
      const current = [...r.bids].reverse().find(b => b.t <= s.t)!;
      expect(s.t - current.t, s.line.parts[0].text).toBeLessThanOrEqual(950);
      const word = mlPriceWord(current.amount);
      if (word) expect(s.line.parts[0].text, `at ${s.t}`).toBe(`${word}!`);
    }
  });

  it('commentary heard: at most 3 per lot, 8 s apart, never in frenzy', () => {
    const heard = r.spoken.filter(s => s.line.storyline && s.line.storyline !== 'randomiser' && !s.cut);
    const lotOf = (t: number) => r.lots.filter(x => x <= t).length;
    const perLot = new Map<number, number>();
    for (const s of heard) perLot.set(lotOf(s.line.at - 1_750_000_000_000), (perLot.get(lotOf(s.line.at - 1_750_000_000_000)) ?? 0) + 1);
    for (const [lot, n] of perLot) expect(n, `lot ${lot}`).toBeLessThanOrEqual(3);
    const at = heard.map(s => s.line.at).sort((a, b) => a - b);
    for (let i = 1; i < at.length; i++) expect(at[i] - at[i - 1], `commentary at ${at[i] - 1_750_000_000_000}`).toBeGreaterThanOrEqual(8000);
    for (const s of r.spoken.filter(x => x.kind === 'color')) expect(s.level).not.toBe('frenzy');
  });

  it('no colour line overlaps a countdown call', () => {
    const timers = r.spoken.filter(s => s.kind === 'timer');
    for (const c of r.spoken.filter(s => s.kind === 'color'))
      for (const t of timers) expect(c.t < t.endT && t.t < c.endT, `colour at ${c.t} vs timer at ${t.t}`).toBe(false);
  });

  it('hot lines are short: heated bid lines at most 2 parts, frenzy bid lines on the peak reference', () => {
    for (const s of r.spoken.filter(x => x.kind === 'bid')) {
      if (s.level === 'heated') expect(s.line.parts.length).toBeLessThanOrEqual(2);
      if (s.level === 'frenzy') expect(s.line.parts.every(p => p.ref === 'peak')).toBe(true);
    }
  });
});

describe('commentary replay: storylines in the whole auction', () => {
  // Spoken (a bid-line tail in a fast duel may be cut by the next bid: still heard in part).
  const said = (storyline: string) => W.spoken.filter(s => s.line.storyline === storyline);

  it('tells the stories the data holds', () => {
    for (const s of ['reunion', 'streak', 'rivalry', 'bargain', 'need', 'silent', 'progress', 'first', 'callout:record', 'callout:duel', 'callout:firstSale', 'breath', 'randomiser'])
      expect(said(s).length, s).toBeGreaterThan(0);
  });

  it('reaches frenzy in the four-team scrum and speaks the chant', () => {
    expect(W.levels.some(([, l]) => l === 'frenzy')).toBe(true);
    expect(W.spoken.some(s => s.kind === 'bid' && s.level === 'frenzy' && s.line.parts.length === 1)).toBe(true);
  });

  it('the randomiser: intro, six reveals, outro, then the end of the auction', () => {
    const r = W.spoken.filter(s => s.line.storyline === 'randomiser');
    expect(r.map(s => s.kind)).toEqual(['status', 'sold', 'sold', 'sold', 'sold', 'sold', 'sold', 'status']);
    expect(W.spoken.at(-1)!.line.sources[0]).toMatch(/^status\.end/);
  });
});
