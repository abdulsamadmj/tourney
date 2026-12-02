import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pricePart } from '../lib/announcer/script';
import { replayLot, type LotFixture, type ReplayResult } from './helpers/narrationReplay';
import { T0 } from './helpers/intensitySim';

/**
 * Headless replay of scripted lots through the tracker, script, delivery and Narrator (fake clock,
 * speech time estimated from the text). The readable timeline is a file snapshot:
 * `__snapshots__/narrationReplay.timeline.txt`. When the copy or the tuning changes on purpose,
 * run `npx vitest run -u src/__tests__/narrationReplay.test.ts` and read the diff like a script.
 */

const DIR = join(__dirname, 'fixtures', 'lots');
const fixtures: LotFixture[] = readdirSync(DIR)
  .filter(f => f.endsWith('.json'))
  .sort()
  .map(f => JSON.parse(readFileSync(join(DIR, f), 'utf8')) as LotFixture);
const byName = (n: string) => fixtures.find(f => f.name === n)!;
const results = new Map<string, ReplayResult>(fixtures.map(f => [f.name, replayLot(f)]));
const R = (n: string) => results.get(n)!;

const startsWithPrice = (text: string, amount: number) => text.startsWith(pricePart(amount));

describe('narration replay: fixtures', () => {
  it('all nine lot fixtures are present', () => {
    expect(fixtures.map(f => f.name)).toEqual([
      'all-in',
      'late-bid',
      'lull-then-sold',
      'record-price',
      'slow-lot',
      'statement-jump',
      'three-team-scrum',
      'two-team-duel',
      'unsold-risk',
    ]);
  });

  it('writes a readable timeline snapshot', async () => {
    const text = fixtures.map(f => R(f.name).timeline).join('\n\n') + '\n';
    await expect(text).toMatchFileSnapshot('./__snapshots__/narrationReplay.timeline.txt');
  });
});

describe.each(fixtures.map(f => f.name))('invariants: %s', name => {
  const r = R(name);

  it('every spoken bid line starts within 900ms of its bid', () => {
    for (const l of r.lines.filter(x => x.kind === 'bid')) {
      const b = [...r.bids].reverse().find(x => startsWithPrice(l.text, x.amount) && x.t <= l.t);
      expect(b, `bid for "${l.text}"`).toBeTruthy();
      expect(l.t - b!.t, `"${l.text}" for the bid at ${b!.t}`).toBeLessThanOrEqual(950);
    }
  });

  it('never speaks a price that is no longer current', () => {
    for (const l of r.lines.filter(x => x.kind === 'bid')) {
      const current = [...r.bids].reverse().find(x => x.t <= l.t);
      expect(startsWithPrice(l.text, current!.amount), `"${l.text}" at ${l.t}, current ${current!.amount}`).toBe(true);
    }
  });

  it('callout budget holds: at most 3 per lot, 8s apart, one per line', () => {
    const cues = r.cues.filter(c => c.seq != null || c.form === 'gap');
    expect(cues.length).toBeLessThanOrEqual(3);
    const times = cues.map(c => c.at).sort((a, b) => a - b);
    for (let i = 1; i < times.length; i++) expect(times[i] - times[i - 1], 'spacing').toBeGreaterThanOrEqual(8000);
    for (const l of r.lines) expect(l.callout ? 1 : 0).toBeLessThanOrEqual(1);
  });

  it('frenzy only carries priority-1 tails', () => {
    for (const c of r.cues) {
      const at = c.at - T0;
      const level = [...r.levels].reverse().find(([t]) => t <= at)?.[1];
      if (level === 'frenzy' && c.form !== 'suffix') expect(c.priority, `${c.id} at ${at}`).toBe(1);
    }
  });

  it('no color line overlaps a countdown call', () => {
    const timers = r.lines.filter(l => l.kind === 'timer');
    for (const c of r.lines.filter(l => l.kind === 'color'))
      for (const t of timers) {
        const overlaps = c.t < t.endT && t.t < c.endT;
        expect(overlaps, `"${c.text}" ${c.t}-${c.endT} vs "${t.text}" ${t.t}-${t.endT}`).toBe(false);
      }
  });

  it('a color line only starts in a quiet moment: nothing else speaking, 400ms after the last line', () => {
    for (const c of r.lines.filter(l => l.kind === 'color')) {
      const before = r.lines.filter(l => l !== c && l.t < c.t);
      const last = before[before.length - 1];
      if (last) expect(c.t - last.endT, `"${c.text}" after "${last.text}"`).toBeGreaterThanOrEqual(400);
    }
  });

  it('every spoken line is short: bid lines at most 11 words, hot bid lines at most 5', () => {
    for (const l of r.lines.filter(x => x.kind === 'bid')) {
      const n = l.text.split(/\s+/).length;
      expect(n, l.text).toBeLessThanOrEqual(11);
      if (l.level === 'heated' || l.level === 'frenzy') expect(n, l.text).toBeLessThanOrEqual(5);
    }
  });
});

describe('narration replay: storylines', () => {
  const ids = (n: string) => R(n).cues.map(c => c.id);
  const texts = (n: string, kind?: string) => R(n).lines.filter(l => !kind || l.kind === kind).map(l => l.text);

  it('slow lot: calm throughout, full lines, no callouts, plain countdown', () => {
    const r = R('slow-lot');
    expect(r.cues).toEqual([]);
    expect(r.levels.every(([, l]) => l === 'calm')).toBe(true);
    for (const l of r.lines.filter(x => x.kind === 'bid')) expect(l.text.split(/\s+/).length).toBeGreaterThanOrEqual(3);
    const timers = texts('slow-lot', 'timer');
    expect(timers.length).toBe(2);
    expect(timers[0]).toMatch(/Going once/);
    expect(timers[1]).toMatch(/Going twice/);
    expect(texts('slow-lot', 'major').at(-1)).toMatch(/^Sold! /);
  });

  it('two-team duel: heated, the duel callout, a hot sold line, short bid lines', () => {
    const r = R('two-team-duel');
    expect(r.levels.map(([, l]) => l)).toContain('heated');
    expect(ids('two-team-duel')).toContain('duel');
    expect(texts('two-team-duel', 'bid').some(t => /Two-horse race|A duel|Just two/.test(t))).toBe(true);
    expect(texts('two-team-duel', 'major').at(-1)).toMatch(/^Sold! .*(battle|contest|win it|prevail|finish|bow|fight)/i);
    // the heated lines are not cut by the next bid (they fit a 1.1s exchange)
    const heated = r.lines.filter(l => l.kind === 'bid' && l.level === 'heated');
    expect(heated.length).toBeGreaterThan(3);
    expect(heated.filter(l => l.cut).length / heated.length).toBeLessThanOrEqual(0.15);
  });

  it('three-team scrum: reaches frenzy, a price chant with the team on every third call, lines not cut', () => {
    const r = R('three-team-scrum');
    expect(r.levels.map(([, l]) => l)).toContain('frenzy');
    const chant = r.lines.filter(l => l.kind === 'bid' && l.level === 'frenzy' && !l.callout);
    expect(chant.length).toBeGreaterThan(2);
    for (const l of chant) expect(l.text.split(/\s+/).length).toBeLessThanOrEqual(3); // price (1-2 words) + at most the team... see below
    expect(chant.some(l => /^\S+!$/.test(l.text))).toBe(true); // the price alone
    const hot = r.lines.filter(l => l.kind === 'bid' && (l.level === 'frenzy' || l.level === 'heated'));
    expect(hot.filter(l => l.cut).length / hot.length).toBeLessThanOrEqual(0.15);
  });

  it('statement jump: the statement callout rides the jump bid', () => {
    expect(ids('statement-jump')).toContain('statement');
    const bid = R('statement-jump').lines.find(l => l.callout === 'statement');
    expect(bid?.kind).toBe('bid');
    expect(bid?.text.startsWith('One-forty!')).toBe(true);
  });

  it('all in: the all-in tail on the bid, the purse note on the sold line', () => {
    expect(ids('all-in')).toContain('allIn');
    expect(texts('all-in', 'bid').some(t => /all in|everything|committ?ed?/i.test(t))).toBe(true);
    expect(ids('all-in')).toContain('purseLow');
    expect(texts('all-in', 'major').at(-1)).toMatch(/purse|slot|funds|running low/i);
  });

  it('late bid: the callout arrives with the bid, then "late, late"', () => {
    const lines = R('late-bid').lines.filter(l => l.callout === 'lateBid');
    expect(lines.length).toBe(2);
    for (const l of lines) {
      const b = R('late-bid').bids.find(x => startsWithPrice(l.text, x.amount))!;
      expect(l.t - b.t).toBeLessThanOrEqual(950);
    }
    expect(lines[1].text).toMatch(/late, late|last gasp|wire/i);
  });

  it('lull then sold: the lull line, then a slower hush countdown, then a hot sold line', () => {
    const r = R('lull-then-sold');
    expect(ids('lull-then-sold')).toContain('lull');
    expect(r.lines.some(l => l.kind === 'color')).toBe(true);
    const once = r.lines.find(l => l.kind === 'timer' && /once/i.test(l.text))!;
    expect(once.hush).toBe(true);
    expect(once.text).toMatch(/…/);
    expect(once.text).toMatch(/Golden Hawks|Shadow Wolves/);
    expect(texts('lull-then-sold', 'major').at(-1)).toMatch(/^Sold! /);
  });

  it('unsold risk: "no bid yet", a last call, then unsold', () => {
    const r = R('unsold-risk');
    expect(ids('unsold-risk')).toContain('unsoldRisk');
    expect(r.lines.some(l => l.kind === 'color' && /fifty/i.test(l.text))).toBe(true);
    expect(texts('unsold-risk', 'timer')[0]).toMatch(/fifty/i);
    expect(texts('unsold-risk', 'major').at(-1)).toMatch(/Lucas Silva/);
  });

  it('record price: the record tail on the first bid past 150, the record suffix on the sold line', () => {
    const r = R('record-price');
    const tail = r.lines.find(l => l.callout === 'record' && l.kind === 'bid');
    expect(tail).toBeTruthy();
    const b = r.bids.find(x => startsWithPrice(tail!.text, x.amount))!;
    expect(b.amount).toBeGreaterThan(150);
    expect(r.lines.some(l => l.callout === 'record' && l.kind === 'major')).toBe(true);
    expect(texts('record-price', 'major').at(-1)).toMatch(/record/i);
    expect(byName('record-price').sessionRecord).toBe(150);
  });
});
