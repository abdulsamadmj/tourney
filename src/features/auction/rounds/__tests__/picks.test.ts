import { describe, expect, it } from 'vitest';
import type { RandomiserPick, RandomiserRoundState } from '@/types/database.types';
import { detectNewPicks, pickKey, STALE_PICK_MS } from '../picks';

const NOW = Date.UTC(2026, 11, 5, 20, 0, 0);
const iso = (ms: number) => new Date(ms).toISOString();
const pick = (seq: number, at = NOW - 1000): RandomiserPick => ({ seq, player_id: `p${seq}`, team_id: 't1', at: iso(at), by: 'captain' });
const state = (picks: RandomiserPick[], started_at = iso(NOW - 60_000)): RandomiserRoundState => ({
  kind: 'randomiser',
  order: ['t1', 't2'],
  turn: 0,
  round: 1,
  picks,
  done: false,
  started_at,
});

describe('detectNewPicks', () => {
  it('never replays the picks present at first load', () => {
    const r = detectNewPicks(null, state([pick(1), pick(2)]), NOW);
    expect(r.fresh).toEqual([]);
    expect(r.seen.size).toBe(2);
  });

  it('first load outside the round: later picks are all new', () => {
    const first = detectNewPicks(null, null, NOW);
    expect(first.seen.size).toBe(0);
    const r = detectNewPicks(first.seen, state([pick(1)]), NOW);
    expect(r.fresh.map(p => p.seq)).toEqual([1]);
  });

  it('returns only picks newer than those seen, in seq order', () => {
    const s0 = state([pick(1)]);
    const a = detectNewPicks(null, s0, NOW);
    const b = detectNewPicks(a.seen, state([pick(3), pick(1), pick(2)]), NOW);
    expect(b.fresh.map(p => p.seq)).toEqual([2, 3]);
    const c = detectNewPicks(b.seen, state([pick(1), pick(2), pick(3)]), NOW);
    expect(c.fresh).toEqual([]);
  });

  it('a new round (new started_at) is new even with the same seq', () => {
    const a = detectNewPicks(null, state([pick(1)]), NOW);
    const b = detectNewPicks(a.seen, state([pick(1)], iso(NOW - 5000)), NOW);
    expect(b.fresh.map(p => p.seq)).toEqual([1]);
  });

  it('marks stale picks seen without animating them', () => {
    const a = detectNewPicks(new Set(), state([pick(1, NOW - STALE_PICK_MS - 1), pick(2)]), NOW);
    expect(a.fresh.map(p => p.seq)).toEqual([2]);
    expect(a.seen.has(pickKey(state([]), pick(1)))).toBe(true);
  });

  it('keeps the seen set when the round ends', () => {
    const a = detectNewPicks(null, state([pick(1)]), NOW);
    const b = detectNewPicks(a.seen, null, NOW);
    expect(b.fresh).toEqual([]);
    expect(b.seen).toBe(a.seen);
  });
});
