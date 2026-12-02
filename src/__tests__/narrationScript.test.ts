import { describe, it, expect } from 'vitest';
import {
  BID_LEVEL_POOLS,
  COUNTDOWN_POOLS,
  DEFAULT_CALLOUTS,
  LinePicker,
  MOMENT_SPEED,
  SOLD_POOLS,
  bidLine,
  bidWords,
  calloutLine,
  countdownLine,
  defaultAnnouncerScript,
  poolFor,
  soldLine,
  splitParts,
  type BidCtx,
  type BidMoment,
  type CalloutCtx,
} from '../lib/announcer/script';
import { CALLOUT_IDS, INTENSITY_LEVELS, type CalloutId, type CueData, type CueForm, type IntensityLevel } from '../features/auction/live/intensity';

/**
 * Copy checks for the intensity pools (design 4.1): every pool speaks at every level, hot levels
 * are short, tails and suffixes carry no price, nothing speaks a rating, no impossible "again".
 */

const TEAMS = ['Blue Thunder', 'Red Titans', 'Shadow Wolves', 'Golden Hawks', 'Apex Predators'];
const MOMENTS: BidMoment[] = ['firstBid', 'bid', 'war', 'jump', 'burst'];
const PRICES = [60, 100, 105, 150, 180, 200];

const bidCtx = (team: string, amount: number, level: IntensityLevel, count = 1): BidCtx => ({
  team,
  amount,
  price: bidWords(amount),
  previousTeam: 'Somebody Else',
  increments: 1,
  level,
  count,
});
const words = (s: string) => s.trim().split(/\s+/).filter(Boolean);
/** Words after the price part (the tail). */
const tailWords = (raw: string) => splitParts(raw).slice(1).flatMap(words).length;
const allParts = (raws: string[]) => raws.flatMap(r => splitParts(r));

const RATING_WORDS = /\b(rating|rated|stats?|statistics?|overall|score|points?)\b|\d/i;
const GENDERED = /\b(he|him|his|himself|she|her|hers|herself|boy|lad|lady)\b/i;
const REPEATED_LETTERS = /(.)\1{2,}/i;
const SHOUTING = /\b[A-Z]{3,}\b/;

function checkCopy(raw: string, label: string) {
  for (const part of splitParts(raw)) {
    expect((part.match(/!/g) ?? []).length, `${label}: "${part}" has more than one "!"`).toBeLessThanOrEqual(1);
    expect(part, label).not.toMatch(/[!?]{2,}/);
    expect(part, label).not.toMatch(RATING_WORDS);
    expect(part, label).not.toMatch(GENDERED);
    expect(part, label).not.toMatch(REPEATED_LETTERS);
    expect(part, label).not.toMatch(SHOUTING);
  }
}

describe('bid pools: every moment, every level', () => {
  it('returns non-empty strings, in order, with clean copy', () => {
    for (const m of MOMENTS)
      for (const level of INTENSITY_LEVELS) {
        const fn = BID_LEVEL_POOLS[m][level];
        expect(fn, `${m}/${level} missing`).toBeTypeOf('function');
        for (const team of TEAMS)
          for (const count of [1, 3, 4, 6, 9]) {
            const out = fn!(bidCtx(team, 150, level, count));
            expect(out.length, `${m}/${level}`).toBeGreaterThan(0);
            for (const raw of out) {
              expect(raw.trim().length).toBeGreaterThan(0);
              checkCopy(raw, `${m}/${level}`);
              // the price is always its own first part
              expect(splitParts(raw)[0], `${m}/${level}: ${raw}`).toBe(`${bidWords(150).charAt(0).toUpperCase()}${bidWords(150).slice(1)}!`);
            }
          }
      }
  });

  it('calm, building and heated offer 3-4 variants, so nothing repeats on a run of bids', () => {
    for (const m of MOMENTS)
      for (const level of ['calm', 'building', 'heated'] as const) {
        if (m === 'burst' && level === 'heated') continue; // a hot burst is the price alone
        const n = BID_LEVEL_POOLS[m][level]!(bidCtx('Blue Thunder', 150, level)).length;
        expect(n, `${m}/${level}`).toBeGreaterThanOrEqual(3);
        expect(n, `${m}/${level}`).toBeLessThanOrEqual(4);
        expect(new Set(BID_LEVEL_POOLS[m][level]!(bidCtx('Blue Thunder', 150, level))).size, `${m}/${level} duplicates`).toBe(n);
      }
  });

  it('words after the price: calm <= 5, building <= 4, heated <= 2, frenzy <= 2 (usually none)', () => {
    const cap: Record<IntensityLevel, number> = { calm: 5, building: 4, heated: 2, frenzy: 2 };
    for (const m of MOMENTS)
      for (const level of INTENSITY_LEVELS)
        for (const team of TEAMS.filter(t => words(t).length <= 2))
          for (const count of [1, 2, 3, 4, 5, 6])
            for (const raw of BID_LEVEL_POOLS[m][level]!(bidCtx(team, 150, level, count)))
              expect(tailWords(raw), `${m}/${level}: ${raw}`).toBeLessThanOrEqual(cap[level]);
  });

  it('heated lines stay short even with a one-hundred call: price plus tail at most 4 words', () => {
    for (const m of MOMENTS)
      for (const amount of [100, 200, 150])
        for (const raw of BID_LEVEL_POOLS[m].heated!(bidCtx('Red Titans', amount, 'heated'))) {
          const n = splitParts(raw).flatMap(words).length;
          expect(n, raw).toBeLessThanOrEqual(5); // "A hundred!" is two words
          expect(tailWords(raw), raw).toBeLessThanOrEqual(2);
        }
  });

  it('frenzy is a chant: the price alone, the bare team name on every third call', () => {
    // a burst (3+ bids in 2s) is the price alone at heated and frenzy: the next bid would cut anything longer
    for (const level of ['heated', 'frenzy'] as const)
      for (const count of [1, 3, 6]) expect(BID_LEVEL_POOLS.burst[level]!(bidCtx('Blue Thunder', 160, level, count))).toEqual(['one-sixty!']);
    for (const m of ['bid', 'war'] as const) {
      for (const count of [1, 2, 4, 5, 7, 8]) expect(BID_LEVEL_POOLS[m].frenzy!(bidCtx('Blue Thunder', 160, 'frenzy', count))).toEqual(['one-sixty!']);
      for (const count of [3, 6, 9]) expect(BID_LEVEL_POOLS[m].frenzy!(bidCtx('Blue Thunder', 160, 'frenzy', count))).toEqual(['one-sixty!|Blue Thunder!']);
    }
    // a jump keeps the team (or "Big jump!"), never more
    for (const raw of BID_LEVEL_POOLS.jump.frenzy!(bidCtx('Blue Thunder', 160, 'frenzy'))) expect(tailWords(raw)).toBeLessThanOrEqual(2);
  });

  it('no variant says "again" or "still": a team cannot outbid itself', () => {
    for (const m of MOMENTS)
      for (const level of INTENSITY_LEVELS)
        for (const raw of BID_LEVEL_POOLS[m][level]!(bidCtx('Blue Thunder', 150, level, 3))) expect(raw, `${m}/${level}`).not.toMatch(/\b(again|still|back to)\b/i);
    // the default script too: no level, a bid from the leader's own team
    const sc = defaultAnnouncerScript;
    for (const prev of ['Blue Thunder', 'Red Titans'])
      for (const raw of sc.bid({ team: 'Blue Thunder', amount: 70, price: 'seventy', previousTeam: prev, increments: 1 })) expect(raw).not.toMatch(/\b(again|still)\b/i);
  });

  it('every team name stays out of the price part, tails stay price-free', () => {
    for (const m of MOMENTS)
      for (const level of INTENSITY_LEVELS)
        for (const raw of BID_LEVEL_POOLS[m][level]!(bidCtx('Blue Thunder', 160, level, 3))) {
          const [, ...tail] = splitParts(raw);
          for (const p of tail) expect(p.toLowerCase(), raw).not.toContain(bidWords(160));
        }
  });
});

describe('script entry points pick the level pool', () => {
  const sc = defaultAnnouncerScript;
  const b = { amount: 140, team: 'Blue Thunder', previousTeam: 'Red Titans', delta: 10, increment: 10, burst: 1 };

  it('each level speaks its own tier; no level is today\'s line', () => {
    const line = (level?: IntensityLevel, count = 5) => bidLine(sc, new LinePicker(() => 0), { ...b, count, level })?.text ?? '';
    expect(line(undefined)).toMatch(/^One-forty! Blue Thunder/); // today's war lines (count 5)
    expect(line('calm')).toMatch(/^One-forty! Blue Thunder .+/);
    expect(tailWords(bidLine(sc, new LinePicker(() => 0), { ...b, count: 5, level: 'heated' })!.parts.join('|'))).toBeLessThanOrEqual(2);
    expect(line('frenzy', 5)).toBe('One-forty!');
    expect(line('frenzy', 6)).toBe('One-forty! Blue Thunder!');
  });

  it('hush wins over the level, a missing key falls back', () => {
    const pools = { heated: () => ['heated'], hush: () => ['hush'] };
    expect(poolFor(pools, { level: 'heated', hush: true })).toEqual(['hush']);
    expect(poolFor(pools, { level: 'heated' })).toEqual(['heated']);
    expect(poolFor(pools, { level: 'calm' })).toBeNull();
    expect(poolFor(pools, {})).toBeNull();
  });
});

describe('quick exchanges at a low level', () => {
  const sc = defaultAnnouncerScript;
  const b = { amount: 90, team: 'Blue Thunder', previousTeam: 'Red Titans', delta: 10, increment: 10 };
  it('another bid within 2s at calm or building: the price plus the team, or the price alone', () => {
    for (const level of ['calm', 'building'] as const)
      for (const count of [2, 3, 5]) {
        const picker = new LinePicker(() => 0.3);
        for (let amount = 60; amount <= 130; amount += 10) {
          const l = bidLine(sc, picker, { ...b, amount, count, level, burst: 2 })!;
          expect(l.parts.slice(1).flatMap(words).length, l.text).toBeLessThanOrEqual(2);
        }
      }
  });
  it('a slow exchange keeps the fuller calm lines; heated is unchanged', () => {
    const slow = bidLine(sc, new LinePicker(() => 0), { ...b, count: 2, level: 'calm', burst: 1 })!;
    expect(slow.parts.slice(1).flatMap(words).length).toBeGreaterThan(2);
    for (const level of ['heated', 'frenzy'] as const) {
      const a = bidLine(sc, new LinePicker(() => 0), { ...b, count: 3, level, burst: 2 })!.text;
      const c = bidLine(sc, new LinePicker(() => 0), { ...b, count: 3, level, burst: 1 })!.text;
      expect(a).toBe(c);
    }
  });
  it('heated and quick with a two-word price: the price alone (a tail would run past the next bid)', () => {
    expect(bidLine(sc, new LinePicker(() => 0), { ...b, amount: 100, count: 6, level: 'heated', burst: 2 })!.text).toBe('A hundred!');
    expect(bidLine(sc, new LinePicker(() => 0), { ...b, amount: 200, count: 6, level: 'heated', burst: 2 })!.text).toBe('Two hundred!');
    expect(bidLine(sc, new LinePicker(() => 0), { ...b, amount: 110, count: 6, level: 'heated', burst: 2 })!.parts.length).toBe(2); // one-word price keeps its tail
    expect(bidLine(sc, new LinePicker(() => 0), { ...b, amount: 100, count: 6, level: 'heated', burst: 1 })!.parts.length).toBe(2); // not quick
  });

  it('a quick burst is the price alone', () => {
    expect(bidLine(sc, new LinePicker(() => 0), { ...b, burst: 3, count: 4, level: 'calm' })!.text).toBe('Ninety!');
  });
});

describe('countdown and sold forms by peak level', () => {
  const ctx = (extra = {}) => ({ team: 'Golden Hawks', amount: 180, price: 'one-eighty', ...extra });
  it('hush forms are slow: ellipses, 2-3 parts, price and team in the once call', () => {
    for (const raw of COUNTDOWN_POOLS.goingOnce.hush!(ctx())) {
      checkCopy(raw, 'hush once');
      expect(raw).toContain('…');
      expect(raw.toLowerCase()).toContain('going once');
      expect(raw.toLowerCase()).toContain('one-eighty');
      expect(raw).toContain('Golden Hawks');
    }
    for (const raw of COUNTDOWN_POOLS.goingTwice.hush!(ctx())) {
      checkCopy(raw, 'hush twice');
      expect(raw).toContain('…');
    }
  });
  it('hot-lot forms carry price and team once, and a warning twice; both have 3 variants', () => {
    for (const level of ['heated', 'frenzy'] as const) {
      const once = COUNTDOWN_POOLS.goingOnce[level]!(ctx());
      const twice = COUNTDOWN_POOLS.goingTwice[level]!(ctx());
      expect(once.length).toBe(3);
      expect(twice.length).toBe(3);
      for (const raw of once) {
        checkCopy(raw, `${level} once`);
        expect(raw.toLowerCase()).toContain('one-eighty');
        expect(raw).toContain('Golden Hawks');
        expect(raw.toLowerCase()).toContain('going once');
      }
      for (const raw of twice) {
        checkCopy(raw, `${level} twice`);
        expect(raw.toLowerCase()).toContain('going twice');
      }
    }
  });
  it('calm and building lots keep the short forms', () => {
    const sc = defaultAnnouncerScript;
    for (const peakLevel of ['calm', 'building'] as const) {
      const once = countdownLine(sc, new LinePicker(() => 0), 'goingOnce', { team: 'Golden Hawks', amount: 90, peakLevel });
      expect(once?.text).not.toContain('Golden Hawks');
    }
  });
  it('sold: every peak level says the team and the price, hot lots close on a beat', () => {
    for (const level of INTENSITY_LEVELS) {
      const out = SOLD_POOLS[level]!({ name: 'A', team: 'Golden Hawks', amount: 180, price: 'one-eighty', peakLevel: level });
      expect(out.length, level).toBeGreaterThanOrEqual(3);
      for (const raw of out) {
        checkCopy(raw, `sold/${level}`);
        const parts = splitParts(raw);
        expect(parts[0]).toBe('Sold!');
        expect(raw).toContain('Golden Hawks');
        expect(raw.toLowerCase()).toContain('one-eighty!');
        if (level === 'heated' || level === 'frenzy') expect(parts.length, raw).toBeGreaterThanOrEqual(3);
      }
      expect(SOLD_POOLS[level]!({ name: 'A', team: null, amount: 180, price: 'one-eighty' })).toEqual([]);
    }
    for (const level of ['heated', 'frenzy'] as const)
      expect(SOLD_POOLS[level]!({ name: 'A', team: 'Golden Hawks', amount: 180, price: 'one-eighty' }).some(r => /battle/i.test(r)), level).toBe(true);
  });
  it('soldLine keeps the "Sold! + price" short form for every peak level', () => {
    for (const peakLevel of INTENSITY_LEVELS) {
      const l = soldLine(defaultAnnouncerScript, new LinePicker(() => 0), { name: 'A', team: 'Red Titans', amount: 150, peakLevel });
      expect(l?.alt).toEqual(['Sold!', 'One-fifty!']);
      expect(l?.parts).toContain('One-fifty!');
    }
  });
});

/* ------------------------------------------------------------------ callouts */

const FORMS: Record<CalloutId, CueForm[]> = {
  record: ['tail', 'suffix'],
  lateBid: ['tail'],
  allIn: ['tail'],
  statement: ['tail'],
  newEntrant: ['tail'],
  duel: ['tail'],
  lull: ['gap'],
  unsoldRisk: ['gap'],
  reentry: ['tail'],
  milestone: ['gap'],
  firstSale: ['suffix'],
  purseLow: ['suffix'],
};
const DATA: Record<CalloutId, CueData[]> = {
  record: [{}],
  lateBid: [{ late: 'late' }, { late: 'lateLate' }],
  allIn: [{}],
  statement: [{}],
  newEntrant: [{ ordinal: 3 }, { ordinal: 4 }, { ordinal: 5 }],
  duel: [{ beat: 4 }, { beat: 8 }],
  lull: [{}],
  unsoldRisk: [{}],
  reentry: [{}],
  milestone: [{ multiple: 2 }, { multiple: 3 }],
  firstSale: [{}],
  purseLow: [{ purse: 'lastSlot' }, { purse: 'purse' }],
};
const LEVELS: Array<IntensityLevel | null> = [null, 'calm', 'building', 'heated', 'frenzy'];

const cctx = (id: CalloutId, form: CueForm, level: IntensityLevel | null, data: CueData): CalloutCtx => ({
  team: 'Golden Hawks',
  teams: ['Golden Hawks', 'Red Titans'],
  amount: id === 'unsoldRisk' ? 50 : 160,
  price: id === 'unsoldRisk' ? 'fifty' : 'one-sixty',
  level,
  form,
  data,
});

/** Every (id, form, level, data) combination. */
function* combos() {
  for (const id of CALLOUT_IDS)
    for (const form of FORMS[id])
      for (const level of LEVELS)
        for (const data of DATA[id]) yield { id, form, level, data, ctx: cctx(id, form, level, data) };
}

describe('callouts: copy for every id, form and level', () => {
  it('every id has 2-4 distinct variants in every context, clean copy', () => {
    for (const { id, form, level, data, ctx } of combos()) {
      const out = DEFAULT_CALLOUTS[id](ctx);
      const label = `${id}/${form}/${level}/${JSON.stringify(data)}`;
      expect(out.length, label).toBeGreaterThanOrEqual(2);
      expect(out.length, label).toBeLessThanOrEqual(4);
      expect(new Set(out).size, `${label} duplicates`).toBe(out.length);
      for (const raw of out) checkCopy(raw, label);
    }
  });

  it('tails and suffixes are price-free (the price is its own clip part); only gap lines may say a price', () => {
    for (const { id, form, level, ctx } of combos()) {
      if (form === 'gap') continue;
      for (const raw of DEFAULT_CALLOUTS[id](ctx)) {
        expect(raw.toLowerCase(), `${id}/${form}/${level}: ${raw}`).not.toContain(ctx.price);
        expect(raw, raw).not.toMatch(/\d/);
        expect(raw.toLowerCase(), raw).not.toMatch(/\b(tokens?|hundred|thousand|fifty|sixty|seventy|eighty|ninety|twenty|thirty|forty)\b/);
      }
    }
    // the one gap line that names a price: the opening price, never a rating
    expect(DEFAULT_CALLOUTS.unsoldRisk(cctx('unsoldRisk', 'gap', null, {})).every(r => r.includes('fifty'))).toBe(true);
  });

  it('hot lots get short callouts: at most 2 words at heated and frenzy (tails), suffixes at most 4', () => {
    for (const { id, form, level, ctx } of combos()) {
      if (form === 'gap' || (level !== 'heated' && level !== 'frenzy')) continue;
      for (const raw of DEFAULT_CALLOUTS[id](ctx)) {
        const n = splitParts(raw).flatMap(words).length;
        expect(n, `${id}/${form}/${level}: ${raw}`).toBeLessThanOrEqual(form === 'tail' ? 2 : 4);
      }
    }
  });

  it('building callout tails stay within 4 words after the price (team name included)', () => {
    for (const { id, form, level, ctx } of combos()) {
      if (form !== 'tail' || level !== 'building') continue;
      for (const raw of DEFAULT_CALLOUTS[id](ctx)) expect(splitParts(raw).flatMap(words).length, `${id}: ${raw}`).toBeLessThanOrEqual(4);
    }
  });

  it('calm callouts can be fuller than hot ones', () => {
    const longest = (level: IntensityLevel | null) =>
      Math.max(...[...combos()].filter(c => c.level === level && c.form === 'tail').flatMap(c => DEFAULT_CALLOUTS[c.id](c.ctx).map(r => splitParts(r).flatMap(words).length)));
    expect(longest('calm')).toBeGreaterThan(longest('heated'));
  });

  it('callouts that name a team use it; generic ones do not need one', () => {
    for (const id of ['lateBid', 'allIn', 'statement', 'reentry', 'purseLow'] as const) {
      const ctx = cctx(id, id === 'purseLow' ? 'suffix' : 'tail', 'calm', id === 'purseLow' ? { purse: 'lastSlot' } : { late: 'late' });
      expect(DEFAULT_CALLOUTS[id](ctx).every(r => r.includes('Golden Hawks')), id).toBe(true);
    }
    for (const id of ['lull', 'milestone', 'firstSale'] as const) {
      const ctx = cctx(id, id === 'firstSale' ? 'suffix' : 'gap', null, { multiple: 2 });
      expect(DEFAULT_CALLOUTS[id](ctx).some(r => r.includes('Golden Hawks')), id).toBe(false);
    }
  });

  it('duel is short at every size and names no team (a duel is a fast exchange)', () => {
    for (const beat of [4, 8])
      for (const level of LEVELS) for (const raw of DEFAULT_CALLOUTS.duel(cctx('duel', 'tail', level, { beat }))) expect(tailWords(`x!|${raw}`), raw).toBeLessThanOrEqual(4), expect(raw).not.toContain('Golden Hawks');
    expect(DEFAULT_CALLOUTS.duel({ ...cctx('duel', 'tail', 'calm', { beat: 4 }), teams: [] }).length).toBeGreaterThanOrEqual(2);
  });

  it('calloutLine builds every id into non-empty parts with the callout id and the tail speed', () => {
    for (const { id, form, level, data } of combos()) {
      const l = calloutLine(defaultAnnouncerScript, new LinePicker(() => 0), { id, form, teams: ['Golden Hawks', 'Red Titans'], amount: 160, data }, { level });
      expect(l?.parts.length, `${id}/${form}/${level}`).toBeGreaterThan(0);
      expect(l?.callout).toBe(id);
    }
  });

  it('moment speeds: tails and suffixes at 1.1 (shared clips), gap lines their own pace', () => {
    for (const id of ['record', 'lateBid', 'allIn', 'statement', 'newEntrant', 'duel', 'reentry', 'firstSale', 'purseLow'] as const) expect(MOMENT_SPEED[id], id).toBe(1.1);
    expect(MOMENT_SPEED.lull).toBe(0.98);
    expect(MOMENT_SPEED.unsoldRisk).toBe(1);
    expect(MOMENT_SPEED.milestone).toBe(1.04);
  });
});

/* ------------------------------------------------------------------ rotation */

describe('variant rotation across a run of bids', () => {
  const sc = defaultAnnouncerScript;

  it('keyed by price: a run of raises never repeats a line and uses every variant', () => {
    for (const level of ['calm', 'building', 'heated'] as const)
      for (const moment of ['bid', 'war'] as const) {
        const picker = new LinePicker(() => 0.5);
        const seen: string[] = [];
        let prev: string | null = null;
        for (let amount = 60; amount <= 200; amount += 10) {
          // war needs count >= 4 (the moment is picked from the count, not forced here)
          const l = bidLine(sc, picker, { amount, team: 'Blue Thunder', previousTeam: 'Red Titans', delta: 10, increment: 10, burst: 1, count: moment === 'war' ? 6 : 2, level });
          expect(l?.moment).toBe(moment);
          const tail = l!.parts.slice(1).join(' ');
          expect(tail, `${level}/${moment} at ${amount}`).not.toBe(prev);
          prev = tail;
          seen.push(tail);
        }
        expect(new Set(seen).size, `${level}/${moment} should use every variant`).toBe(BID_LEVEL_POOLS[moment][level]!(bidCtx('Blue Thunder', 100, level)).length);
      }
  });

  it('random picks never repeat either, at every level and for the countdown / sold pools', () => {
    let seed = 11;
    const rng = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
    const picker = new LinePicker(rng);
    for (const level of INTENSITY_LEVELS) {
      let prev = '';
      for (let i = 0; i < 40; i++) {
        const t = bidLine(sc, picker, { amount: 100 + (i % 7) * 10, team: 'Red Titans', previousTeam: 'Blue Thunder', delta: 10, increment: 10, burst: 1, count: 2 + i, level })!.text;
        if (level !== 'frenzy') expect(t).not.toBe(prev);
        prev = t;
      }
    }
    for (const peakLevel of INTENSITY_LEVELS) {
      const p = new LinePicker(rng);
      let prev = '';
      for (let i = 0; i < 30; i++) {
        const t = soldLine(sc, p, { name: 'A', team: 'Red Titans', amount: 100, peakLevel })!.text;
        expect(t).not.toBe(prev);
        prev = t;
      }
    }
    for (const hush of [true, false]) {
      const p = new LinePicker(rng);
      let prev = '';
      for (let i = 0; i < 30; i++) {
        const t = countdownLine(sc, p, 'goingOnce', { team: 'Red Titans', amount: 180, hush, peakLevel: 'heated' })!.text;
        expect(t).not.toBe(prev);
        prev = t;
      }
    }
  });

  it('callout variants rotate by price step and never repeat back to back', () => {
    for (const id of ['lateBid', 'allIn', 'statement', 'reentry', 'record', 'lull', 'milestone'] as const) {
      const picker = new LinePicker(() => 0);
      let prev = '';
      for (let amount = 60; amount <= 160; amount += 10) {
        const l = calloutLine(sc, picker, { id, form: id === 'lull' || id === 'milestone' ? 'gap' : 'tail', teams: ['Red Titans'], amount, data: { late: 'late', multiple: 2 } }, { level: 'calm', increment: 10 });
        expect(l!.text, `${id} at ${amount}`).not.toBe(prev);
        prev = l!.text;
      }
    }
  });
});

/** The parts of a heated and a frenzy lot, as the owner would hear them (printed on failure only). */
describe('a lot read out loud', () => {
  it('escalates from fuller to shorter lines across the levels', () => {
    const picker = new LinePicker(() => 0);
    const lens = INTENSITY_LEVELS.map(level => {
      const l = bidLine(defaultAnnouncerScript, picker, { amount: 140, team: 'Red Titans', previousTeam: 'Blue Thunder', delta: 10, increment: 10, burst: 1, count: 5, level })!;
      return l.parts.slice(1).flatMap(words).length;
    });
    // calm >= building >= heated >= frenzy (the chant carries the team only every third call)
    expect(lens[0]).toBeGreaterThanOrEqual(lens[1]);
    expect(lens[1]).toBeGreaterThanOrEqual(lens[2]);
    expect(lens[2]).toBeGreaterThanOrEqual(lens[3]);
    expect(allParts(BID_LEVEL_POOLS.bid.frenzy!(bidCtx('Red Titans', 140, 'frenzy', 5)))).toEqual(['One-forty!']);
  });
});
