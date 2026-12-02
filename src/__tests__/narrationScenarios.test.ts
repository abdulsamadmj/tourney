import { describe, it, expect } from 'vitest';
import { SCENARIO_IDS, buildScenario, type NarrationScenarioId, type Scenario } from '../lib/demo/narrationScenarios';
import { replayLot, type FixtureStep, type LotFixture } from './helpers/narrationReplay';

/** The DemoDock scenarios (Duel, Frenzy, Lull, Record): well-formed, and each tells its storyline when replayed. */

const TEAM_IDS = ['red', 'blue', 'wolves', 'hawks', 'apex'];
const START = 50;
const INC = 10;

function fixtureOf(sc: Scenario, record: number | null): LotFixture {
  const steps: FixtureStep[] = [{ t: 0, do: 'nominate' }];
  const lead = 3000; // the nomination line first
  let price = START;
  sc.bids.forEach((b, k) => {
    if (k > 0) price += Math.max(1, b.raise) * INC;
    steps.push({ t: lead + b.at, do: 'bid', team: TEAM_IDS[b.team % TEAM_IDS.length], amount: price });
  });
  const last = steps[steps.length - 1] as { t: number; team: string };
  steps.push({ t: last.t + sc.sellAfterMs, do: 'sold', team: last.team, price });
  return { name: sc.id, description: sc.hears, startingBid: START, timerSeconds: 30, soldCount: 5, sessionRecord: record, tier: 'rest', wallets: {}, endMs: last.t + sc.sellAfterMs + 4000, steps };
}

describe('demo narration scenarios', () => {
  const build = (id: NarrationScenarioId, record: number | null = 120) => buildScenario(id, { startingBid: START, increment: INC, record });

  it('there are four: Duel, Frenzy, Lull, Record', () => {
    expect(SCENARIO_IDS).toEqual(['duel', 'frenzy', 'lull', 'record']);
    expect(SCENARIO_IDS.map(id => build(id).label)).toEqual(['Duel', 'Frenzy', 'Lull', 'Record']);
  });

  it('every scenario is well formed: opens at 0, ordered, a different team each bid, raises of at least one increment', () => {
    for (const id of SCENARIO_IDS) {
      const sc = build(id);
      expect(sc.bids[0].at, id).toBe(0);
      expect(sc.bids.length, id).toBeGreaterThanOrEqual(6);
      for (let i = 1; i < sc.bids.length; i++) {
        expect(sc.bids[i].at, `${id} #${i}`).toBeGreaterThan(sc.bids[i - 1].at);
        expect(sc.bids[i].team, `${id} #${i}`).not.toBe(sc.bids[i - 1].team); // a team can't outbid itself
        expect(sc.bids[i].raise, `${id} #${i}`).toBeGreaterThanOrEqual(1);
      }
      expect(sc.hears.length).toBeGreaterThan(20);
      // within a six-team demo, and affordable on a 1000 purse
      expect(Math.max(...sc.bids.map(b => b.team)), id).toBeLessThan(6);
      expect(START + sc.bids.length * INC * 2, id).toBeLessThan(1000);
    }
  });

  it('record scales with the best price so far: the last bid is above it', () => {
    for (const record of [null, 70, 150, 220]) {
      const sc = build('record', record);
      const first = START + (Math.floor(((record ?? 0) - START) / INC) + 1) * INC; // first bid past the record
      const last = START + (sc.bids.length - 1) * INC;
      expect(last, `record ${record}`).toBeGreaterThan(record ?? 0);
      expect(last - first, `record ${record}`).toBeGreaterThanOrEqual(record == null ? 0 : 5 * INC); // room to spare past it
    }
    expect(build('record').needsSold).toBe(3);
    for (const id of ['duel', 'frenzy', 'lull'] as const) expect(build(id).needsSold).toBe(0);
  });

  it('duel: heated, "Two-horse race" once, a hot sold line, heated lines not cut', () => {
    const r = replayLot(fixtureOf(build('duel'), null));
    expect(r.levels.map(([, l]) => l)).toContain('heated');
    expect(r.cues.map(c => c.id)).toContain('duel');
    expect(r.lines.filter(l => /Two-horse race|A duel|Just two/.test(l.text)).length).toBeLessThanOrEqual(1);
    const hot = r.lines.filter(l => l.kind === 'bid' && (l.level === 'heated' || l.level === 'frenzy'));
    expect(hot.length).toBeGreaterThan(3);
    expect(hot.every(l => !l.cut)).toBe(true);
    expect(r.lines.filter(l => l.kind === 'major').at(-1)?.text).toMatch(/^Sold! /);
  });

  it('frenzy: reaches frenzy, a price chant, nothing clipped', () => {
    const r = replayLot(fixtureOf(build('frenzy'), null));
    expect(r.levels.map(([, l]) => l)).toContain('frenzy');
    const chant = r.lines.filter(l => l.kind === 'bid' && l.level === 'frenzy');
    expect(chant.length).toBeGreaterThanOrEqual(8);
    expect(chant.every(l => !l.cut)).toBe(true);
    expect(chant.every(l => /^[A-Za-z -]+!$/.test(l.text) && l.text.split(' ').length <= 3)).toBe(true);
  });

  it('lull: a fight, then "silence", a slow hush countdown, then sold', () => {
    const r = replayLot(fixtureOf(build('lull'), null));
    expect(r.cues.map(c => c.id)).toContain('lull');
    expect(r.lines.some(l => l.kind === 'color' && l.callout === 'lull')).toBe(true);
    expect(r.lines.find(l => l.kind === 'timer' && /once/i.test(l.text))?.hush).toBe(true);
    expect(r.lines.filter(l => l.kind === 'major').at(-1)?.text).toMatch(/^Sold! /);
  });

  it('record: the record tail rides the first bid past the best price, and the sold line says it again', () => {
    const sc = build('record', 120);
    const r = replayLot(fixtureOf(sc, 120));
    const tail = r.lines.find(l => l.callout === 'record' && l.kind === 'bid');
    expect(tail).toBeTruthy();
    expect(r.lines.some(l => l.callout === 'record' && l.kind === 'major')).toBe(true);
  });
});
