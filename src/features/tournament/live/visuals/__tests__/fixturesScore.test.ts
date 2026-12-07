/**
 * The fixtures reveal's score and its tempo-locked timeline: the screen and the music share one
 * beat grid (titles on downbeats, locks on beats), the layers build round by round, the lock hits
 * climb, the drop lands on the outro, and a late screen joins on a bar line.
 */
import { describe, expect, it } from 'vitest';
import { OWNER_FORMAT } from '@/lib/tournament/format/contract';
import { mockGroupMatches, mockGroups, mockKnockoutMatches } from '../../mock';
import { FX_BEAT_MS, FX_BPM, fixturesModel, fixturesPlan, fxStateAt, type FxPlan } from '../FixturesRevealModel';
import { fixturesScore, fixturesSting, HOOK_RHYTHM, roundLevel, type ScoreNote } from '../FixturesRevealScore';
import { joinPoint } from '@/lib/sfx/scorePlayer';

const NOW = Date.parse('2026-12-12T09:00:00Z');
const groups = mockGroups();
const group = fixturesModel('group', mockGroupMatches(0, false, NOW), groups, OWNER_FORMAT);
const ko = fixturesModel('knockout', mockKnockoutMatches('scheduled', NOW), groups, OWNER_FORMAT);

const beatOf = (ms: number) => ms / FX_BEAT_MS;
const onGrid = (ms: number, step: number) => Math.abs(beatOf(ms) / step - Math.round(beatOf(ms) / step)) < 1e-9;
const cardsOf = (p: FxPlan) => p.beats.flatMap(b => b.cards);
const notesAt = (notes: ScoreNote[], ms: number, v: ScoreNote['v']) => notes.filter(n => n.v === v && Math.abs(n.t - ms) < 0.5);
const inRange = (notes: ScoreNote[], from: number, to: number, v: ScoreNote['v']) => notes.filter(n => n.v === v && n.t >= from - 0.5 && n.t < to - 0.5);

describe('fixturesPlan: tempo-locked at 128 BPM', () => {
  it('group: 1-bar intro, 4-bar rounds, 2-bar outro: 30 bars, about 28 s', () => {
    const p = fixturesPlan(group, false);
    expect(p.bpm).toBe(FX_BPM);
    expect(p.beatMs).toBeCloseTo(468.75, 6);
    expect(p.beats.map(b => beatOf(b.title))).toEqual([4, 20, 36]);
    expect(beatOf(p.outro)).toBe(52);
    expect(beatOf(p.end)).toBe(60);
    expect(p.end).toBeGreaterThan(26_000);
    expect(p.end).toBeLessThan(29_000);
  });

  it('every round title on a downbeat, every lock on a beat, stamp on the eighth after, cards back to back', () => {
    for (const p of [fixturesPlan(group, false), fixturesPlan(ko, false)]) {
      for (const b of p.beats) {
        expect(onGrid(b.title, 4)).toBe(true);
        expect(onGrid(b.end, 4)).toBe(true);
      }
      expect(onGrid(p.outro, 4)).toBe(true);
      expect(onGrid(p.end, 4)).toBe(true);
      const cards = cardsOf(p);
      cards.forEach((c, i) => {
        expect(onGrid(c.in, 1)).toBe(true);
        expect(onGrid(c.lock, 1)).toBe(true);
        expect(onGrid(c.stamp, 0.25)).toBe(true);
        expect(c.in < c.lock && c.lock < c.stamp && c.stamp < c.fly && c.fly < c.landed).toBe(true);
        const next = cards[i + 1];
        if (next && next.beat === c.beat) expect(next.in).toBe(c.landed);
      });
    }
  });

  it('knockout: semis 2 bars, losers’ final 1 bar, the final 2 bars (a 4-beat title), about 15 s', () => {
    const p = fixturesPlan(ko, false);
    expect(ko.beats.map(b => b.key)).toEqual(['SF', '3P', 'F']);
    expect(p.beats.map(b => [beatOf(b.title), beatOf(b.end)])).toEqual([
      [4, 12],
      [12, 16],
      [16, 24],
    ]);
    const final = p.beats[2].cards[0];
    expect(beatOf(final.in)).toBe(20);
    expect(beatOf(final.lock)).toBe(21);
    expect(p.end).toBe(32 * FX_BEAT_MS);
    expect(p.end).toBeGreaterThan(14_000);
    expect(p.end).toBeLessThan(16_000);
  });

  it('a big league uses shorter cards and half-bar rounds; locks stay on the eighth grid', () => {
    const many = { kind: 'group' as const, beats: Array.from({ length: 9 }, (_, b) => ({ key: `md${b}`, title: '', sub: '', cards: Array.from({ length: 5 }, (_, i) => ({ id: `${b}-${i}` }) as never) })) };
    const p = fixturesPlan(many, false);
    expect(p.cardBeats).toBe(1.5);
    for (const b of p.beats) expect(onGrid(b.title, 2)).toBe(true);
    for (const c of cardsOf(p)) expect(onGrid(c.lock, 0.5)).toBe(true);
  });
});

describe('fixturesScore: the music from the same plan', () => {
  const p = fixturesPlan(group, false);
  const mine = new Set(cardsOf(p).slice(1, 3).map(c => c.id));
  const score = fixturesScore(group, p, mine)!;
  const n = score.notes;

  it('notes sorted, on the 128 BPM grid, inside the reveal', () => {
    expect(score.bpm).toBe(128);
    expect(score.barMs).toBeCloseTo(1875, 6);
    for (let i = 1; i < n.length; i++) expect(n[i].t).toBeGreaterThanOrEqual(n[i - 1].t);
    expect(n.every(x => onGrid(x.t, 0.25))).toBe(true);
    expect(score.end).toBeLessThan(p.end);
    expect(n[0].t).toBe(0);
  });

  it('an impact on every round title (a downbeat) and THE DROP on the outro', () => {
    for (const b of p.beats) {
      expect(notesAt(n, b.title, 'impact')).toHaveLength(1);
      expect(notesAt(n, b.title, 'stab')).toHaveLength(1);
    }
    expect(notesAt(n, p.outro, 'impact')).toHaveLength(1);
    expect(notesAt(n, p.outro, 'cheer')).toHaveLength(1);
    expect(notesAt(n, p.outro + 4 * FX_BEAT_MS, 'impact')).toHaveLength(1);
  });

  it('each fixture: whoosh from its in, the lock hit on the visual lock, stamp tick, whip on its fly', () => {
    for (const c of cardsOf(p)) {
      const w = notesAt(n, c.in, 'whoosh');
      expect(w).toHaveLength(1);
      expect(w[0].dur).toBeCloseTo(c.lock - c.in, 6);
      const lock = notesAt(n, c.lock, 'lock');
      expect(lock).toHaveLength(1);
      expect(lock[0].mine).toBe(mine.has(c.id));
      expect(notesAt(n, c.stamp, 'stamp')).toHaveLength(1);
      expect(notesAt(n, c.fly, 'whip')[0].dur).toBeCloseTo(c.landed - c.fly, 6);
      // the screen is on that card's lock at that moment
      expect(fxStateAt(p, c.lock + 1)).toMatchObject({ phase: 'card', step: 'lock', card: { id: c.id } });
    }
  });

  it('the lock hits climb round by round', () => {
    const top = p.beats.map(b => Math.max(...b.cards.map(c => notesAt(n, c.lock, 'lock')[0].n![0])));
    const low = p.beats.map(b => Math.min(...b.cards.map(c => notesAt(n, c.lock, 'lock')[0].n![0])));
    for (let i = 1; i < p.beats.length; i++) {
      expect(top[i]).toBeGreaterThan(top[i - 1]);
      expect(low[i]).toBeGreaterThan(low[i - 1]);
    }
  });

  it('layers stack: round 1 kick + hats, round 2 + bass and claps, round 3 + 16th hats and the arpeggio', () => {
    expect([0, 1, 2].map(r => roundLevel('group', r, 3))).toEqual([0, 1, 2]);
    const count = (r: number, v: ScoreNote['v']) => inRange(n, p.beats[r].title, p.beats[r].end, v).length;
    expect(count(0, 'kick')).toBeGreaterThan(10);
    expect(count(0, 'ohat')).toBeGreaterThan(10);
    expect([count(0, 'bass'), count(0, 'clap'), count(0, 'hat'), count(0, 'arp')]).toEqual([0, 0, 0, 0]);
    expect(count(1, 'bass')).toBeGreaterThan(0);
    expect(count(1, 'clap')).toBeGreaterThan(0);
    expect([count(1, 'hat'), count(1, 'arp')]).toEqual([0, 0]);
    expect(count(2, 'hat')).toBeGreaterThan(0);
    expect(count(2, 'arp')).toBeGreaterThan(10);
  });

  it('a roll and a riser into every round title; a big riser into the drop with the drums out', () => {
    for (const b of p.beats) {
      expect(n.some(x => x.v === 'roll' && x.t < b.title && x.t + (x.dur ?? 0) <= b.title + 0.5 && x.t + (x.dur ?? 0) > b.title - FX_BEAT_MS)).toBe(true);
      expect(n.some(x => x.v === 'riser' && Math.abs(x.t + (x.dur ?? 0) - b.title) < 0.5)).toBe(true);
    }
    const big = n.filter(x => x.v === 'riser' && x.x === 1);
    expect(big).toHaveLength(1);
    expect(big[0].t + big[0].dur!).toBeCloseTo(p.outro, 6);
    expect(inRange(n, p.outro - 2 * FX_BEAT_MS, p.outro, 'kick')).toHaveLength(0);
  });

  it('the hook: on the intro (from its second beat) and back at the drop', () => {
    const intro = n.filter(x => x.v === 'lead' && x.t < p.beats[0].title);
    expect(intro.map(x => beatOf(x.t))).toEqual(HOOK_RHYTHM.map(h => 1 + h));
    const drop = n.filter(x => x.v === 'lead' && x.t >= p.outro && x.t < p.outro + 4 * FX_BEAT_MS);
    expect(drop.map(x => beatOf(x.t - p.outro))).toEqual([...HOOK_RHYTHM]);
    // same tune
    expect(drop.map(x => x.n![0])).toEqual(intro.map(x => x.n![0]));
  });

  it('joins on a bar line: the intro hook, a downbeat a little late, else the next bar', () => {
    const e = score.entries;
    expect(e[0]).toBe(0);
    expect(e).toContain(FX_BEAT_MS);
    for (const b of p.beats) expect(e).toContain(b.title);
    expect(e).toContain(p.outro);
    expect(joinPoint(e, 40, 150)).toBe(0);
    expect(joinPoint(e, FX_BEAT_MS + 100, 150)).toBe(FX_BEAT_MS);
    expect(joinPoint(e, FX_BEAT_MS + 400, 150)).toBe(p.beats[0].title);
    const mid = p.beats[1].title + 900;
    expect(joinPoint(e, mid, 150)).toBe(p.beats[1].title + score.barMs);
    expect(joinPoint(e, p.outro + 500, 150)).toBeNull();
  });
});

describe('fixturesScore: knockout', () => {
  const p = fixturesPlan(ko, false);
  const score = fixturesScore(ko, p)!;
  const n = score.notes;
  const final = p.beats[2];

  it('tense: a heartbeat and a ticking clock, no hats until the final', () => {
    expect(inRange(n, p.beats[0].title, p.beats[0].end, 'heart').length).toBeGreaterThan(0);
    expect(inRange(n, p.beats[0].title, p.beats[0].end, 'tick').length).toBeGreaterThan(8);
    expect(inRange(n, 0, final.title, 'ohat')).toHaveLength(0);
    // the heartbeat doubles in the losers' final's round
    const per = (r: number) => inRange(n, p.beats[r].title, p.beats[r].end, 'heart').length / beatOf(p.beats[r].end - p.beats[r].title);
    expect(per(1)).toBeGreaterThan(per(0));
  });

  it('THE FINAL: the heroic hook over its title, landing on a major chord at the final’s lock', () => {
    const hero = n.filter(x => x.v === 'lead' && x.tag === 'hero' && x.t >= final.title && x.t < final.title + 4 * FX_BEAT_MS);
    expect(hero.map(x => beatOf(x.t - final.title))).toEqual([...HOOK_RHYTHM]);
    const lock = notesAt(n, final.cards[0].lock, 'lock')[0];
    expect(lock.n!.length).toBeGreaterThanOrEqual(3);
    const [r, third] = lock.n!;
    expect(third - r).toBe(4); // major
  });

  it('ends on the drop at the outro', () => {
    expect(notesAt(n, p.outro, 'impact')).toHaveLength(1);
    expect(score.end).toBeLessThan(p.end);
  });
});

describe('reduced motion', () => {
  it('no score, a single short sting', () => {
    expect(fixturesScore(group, fixturesPlan(group, true))).toBeNull();
    const s = fixturesSting('group');
    expect(s.notes[0]).toMatchObject({ t: 0, v: 'impact' });
    expect(s.end).toBeLessThan(1500);
  });
});
