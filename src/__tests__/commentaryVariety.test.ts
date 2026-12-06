import { describe, it, expect } from 'vitest';
import { ML_PHRASEBOOK, VariantMemory, VariantPicker, buildDemoInventory, inventoryKey, seededRandom, templateGroup, type DirectedLine } from '@/lib/commentary';
import { manifestFor, poolRoster, runAuction, spokenOf, variantUses, wholeAuction, windowRepeats, type VariantUse } from './helpers/commentaryRun';

/**
 * Variant memory (owner: "don't say the same things for at least 5 player biddings"): a line does
 * not come back for the same moment and level within 5 lots while the pool has enough variants;
 * with fewer, the least recently used one. Written against whatever the phrasebook holds (its
 * variant counts change), so the assertions are about the rule, not exact lines.
 */

const WINDOW = 5;

/** One choice per lot over `lots` lots; returns the chosen ids. */
function perLot(ids: string[], lots: number, random: () => number, perLotChoices = 1): Array<{ id: string; lot: number }> {
  const m = new VariantMemory(WINDOW);
  const out: Array<{ id: string; lot: number }> = [];
  for (let lot = 1; lot <= lots; lot++) {
    for (let k = 0; k < perLotChoices; k++) {
      const id = ids[m.choose(ids, lot, random)];
      m.use(id, lot);
      out.push({ id, lot });
    }
  }
  return out;
}

describe('VariantMemory: no repeat within the lot window, else least recently used', () => {
  const six = ['a', 'b', 'c', 'd', 'e', 'f'];

  it('6 variants, one line per lot: never the same line within any 5-lot window (any random source)', () => {
    for (const random of [seededRandom(1), seededRandom(42), () => 0, () => 0.999999]) {
      const seq = perLot(six, 200, random);
      const last = new Map<string, number>();
      for (const { id, lot } of seq) {
        if (last.has(id)) expect(lot - last.get(id)!).toBeGreaterThanOrEqual(WINDOW);
        last.set(id, lot);
      }
      // And still varied: every variant is used.
      expect(new Set(seq.map(x => x.id)).size).toBe(6);
    }
  });

  it('fewer variants: the least recently used one (a strict cycle)', () => {
    expect(perLot(['a', 'b', 'c'], 9, () => 0).map(x => x.id).join('')).toBe('abcabcabc');
    // Whatever the random source, a repeat comes only after every other variant had its turn.
    const seq = perLot(['a', 'b', 'c'], 120, seededRandom(7));
    for (let i = 3; i < seq.length; i++) expect(new Set(seq.slice(i - 2, i + 1).map(x => x.id)).size, String(i)).toBe(3);
  });

  it('within one lot (a long bidding war): no line twice before every variant was said, then a cycle', () => {
    const seq = perLot(['a', 'b', 'c', 'd'], 1, seededRandom(3), 12).map(x => x.id);
    expect(new Set(seq.slice(0, 4)).size).toBe(4);
    for (let i = 4; i < seq.length; i++) expect(seq[i]).toBe(seq[i - 4]);
  });

  it('a line used 5 lots ago is fresh again; the random source is injected and drawn only among fresh variants', () => {
    const m = new VariantMemory(WINDOW);
    m.use('a', 1);
    expect(m.recent('a', 5)).toBe(true);
    expect(m.recent('a', 6)).toBe(false);
    let draws = 0;
    const random = () => (draws++, 0);
    expect(m.choose(['a'], 2, random)).toBe(0);
    expect(m.choose(['a', 'b'], 2, random)).toBe(1); // the only fresh one: no draw
    expect(draws).toBe(0);
    expect(m.choose(['a', 'b', 'c'], 2, random)).toBe(1); // b or c: one draw
    expect(draws).toBe(1);
  });

  it('VariantPicker is deterministic per seed, and `index` keeps the plain rotation for shapes', () => {
    const a = new VariantPicker(5);
    const b = new VariantPicker(5);
    for (let lot = 1; lot <= 50; lot++) {
      const x = a.choose(six, lot);
      expect(b.choose(six, lot)).toBe(x);
      a.use([six[x]], lot);
      b.use([six[x]], lot);
    }
    let prev = -1;
    for (let i = 0; i < 100; i++) {
      const x = a.index('shape', 3);
      expect(x).not.toBe(prev);
      prev = x;
    }
  });
});

/* ------------------------------------------------------------------ replays */

const whole = wholeAuction();
const spoken = spokenOf(whole);
const fullKeys = manifestFor(whole, spoken);
const demoItems = buildDemoInventory(ML_PHRASEBOOK, poolRoster(whole, spoken));
const demoKeys = new Set(demoItems.map(i => inventoryKey(i.ref, i.text)));
const demoTemplateIds = new Set(demoItems.flatMap(i => i.sources));

/** Template ids per variant group (the phrasebook's moment x level x tags pools). */
const groupIds = new Map<string, string[]>();
for (const t of ML_PHRASEBOOK.templates) groupIds.set(templateGroup(t.id), [...(groupIds.get(templateGroup(t.id)) ?? []), t.id]);

/** Most uses of a group within any `WINDOW` consecutive lots. */
function maxUsesInWindow(uses: VariantUse[]): number {
  let best = 0;
  for (const u of uses) best = Math.max(best, uses.filter(x => x.lot > u.lot - WINDOW && x.lot <= u.lot).length);
  return best;
}

/**
 * Check the rule over the director's choices (every line it handed to the port, in order):
 *  - a group with at least as many variants (of those the run could say) as its uses in any 5-lot
 *    window never repeats a line within 5 lots;
 *  - otherwise a line comes back within 5 lots only after every other variant was said since its
 *    last use (least recently used).
 */
function checkRule(lines: readonly DirectedLine[]) {
  const uses = variantUses(lines, { withSkipped: true });
  const sayable = new Set(uses.map(u => u.id));
  const byGroup = new Map<string, VariantUse[]>();
  for (const u of uses) byGroup.set(u.group, [...(byGroup.get(u.group) ?? []), u]);
  let roomy = 0;
  for (const [g, list] of byGroup) {
    const variants = (groupIds.get(g) ?? []).filter(id => sayable.has(id));
    if (variants.length >= maxUsesInWindow(list)) {
      if (list.length >= 2) roomy++;
      expect(windowRepeats(list, WINDOW), g).toEqual([]);
      continue;
    }
    list.forEach((u, i) => {
      let prev = -1;
      for (let j = 0; j < i; j++) if (list[j].id === u.id) prev = j;
      if (prev < 0 || u.lot - list[prev].lot >= WINDOW) return;
      const since = new Set(list.slice(prev + 1, i).map(x => x.id));
      for (const other of variants) if (other !== u.id) expect(since.has(other), `${g}: ${u.id} again on lot ${u.lot} before ${other}`).toBe(true);
    });
  }
  return { uses, roomy };
}

describe('variant memory over the whole-auction replay (integrated runtime)', () => {
  const full = runAuction(whole, fullKeys, spoken);
  const demo = runAuction(whole, demoKeys, spoken, { onlyRendered: true });
  // No memory (window 0): every variant is always fresh, i.e. a plain random pick (the old behaviour, roughly).
  const forgetful = runAuction(whole, fullKeys, spoken, { director: { variantWindowLots: 0 } });
  const forgetfulDemo = runAuction(whole, demoKeys, spoken, { onlyRendered: true, director: { variantWindowLots: 0 } });

  it('full inventory: no line within 5 lots where the pool is big enough, least recently used elsewhere', () => {
    const { uses, roomy } = checkRule(full.said);
    expect(uses.at(-1)!.lot).toBeGreaterThanOrEqual(30);
    expect(roomy).toBeGreaterThanOrEqual(10);
  });

  it('demo bundle (onlyRendered): the same rule among the rendered variants only', () => {
    expect(demo.notRendered).toEqual([]);
    for (const l of demo.said) for (const p of l.parts) expect(demoKeys.has(inventoryKey(p.ref, p.text)), p.text).toBe(true);
    const { roomy } = checkRule(demo.said);
    expect(roomy).toBeGreaterThanOrEqual(8);
  });

  it('far fewer repeats within 5 lots than without the memory', () => {
    const reps = (r: typeof full) => windowRepeats(variantUses(r.said), WINDOW).length;
    // (Today about 8 vs 57 on the full inventory, 5 vs 60 on the demo bundle; bounds stay loose as variants are added.)
    for (const [mem, none] of [[reps(full), reps(forgetful)], [reps(demo), reps(forgetfulDemo)]]) {
      expect(mem <= 3 || mem * 3 <= none, `${mem} vs ${none}`).toBe(true);
    }
  });

  it('the once-a-lot moments (nomination intro, hammer, calm reaction, first bid) never repeat within 5 lots', () => {
    for (const [r, rendered] of [[full, null], [demo, demoTemplateIds]] as const) {
      const uses = variantUses(r.said).filter(u => /^(nominate\.intro|sold\.hammer|sold\.reaction|bid\.first)\./.test(u.group));
      expect(uses.length).toBeGreaterThan(30);
      const byGroup = new Map<string, VariantUse[]>();
      for (const u of uses) byGroup.set(u.group, [...(byGroup.get(u.group) ?? []), u]);
      for (const [g, list] of byGroup) {
        const variants = (groupIds.get(g) ?? []).filter(id => !rendered || rendered.has(id));
        if (variants.length >= Math.max(WINDOW, maxUsesInWindow(list))) expect(windowRepeats(list, WINDOW), g).toEqual([]);
      }
    }
  });

  it('is deterministic for an injected random source', () => {
    const text = (r: typeof full) => r.said.map(l => l.parts.map(p => p.text).join(' | '));
    const a = runAuction(whole, fullKeys, spoken, { director: { random: seededRandom(99) } });
    const b = runAuction(whole, fullKeys, spoken, { director: { random: seededRandom(99) } });
    expect(text(a)).toEqual(text(b));
    checkRule(a.said);
  }, 30_000); // two whole auctions: heavy (not slow on its own), times out under full-suite load

  it('every line carries the lot it was said on (the memory survives across snapshots and lots)', () => {
    const lots = full.said.map(l => l.lot);
    for (let i = 1; i < lots.length; i++) expect(lots[i]).toBeGreaterThanOrEqual(lots[i - 1]);
    expect(full.said.filter(l => l.kind === 'nominate').map(l => l.lot)).toEqual([...new Set(full.said.filter(l => l.kind === 'nominate').map(l => l.lot))]);
  });
});
