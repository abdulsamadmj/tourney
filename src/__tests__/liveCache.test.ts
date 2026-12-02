import { describe, expect, it } from 'vitest';
import {
  anyLiveSnapshot,
  dropLiveSnapshot,
  getLiveSnapshot,
  invalidateLiveSnapshots,
  liveSnapshotForAuction,
  putLiveSnapshot,
  type LiveSnapshot,
} from '../lib/cloudflare/liveCache';

const snap = (n: number, id = 't', slug = 'cup') =>
  ({ tournament: { id, slug }, auction: { id: `auc-${id}` }, bids: [], bidLimit: 30, marker: n }) as unknown as LiveSnapshot;
const marker = (s: LiveSnapshot | null) => (s as unknown as { marker: number } | null)?.marker;

describe('live snapshot cache', () => {
  it('keeps the newest snapshot of a room and ignores late, older ones', () => {
    putLiveSnapshot('t', 'e1', 2, snap(2));
    putLiveSnapshot('t', 'e1', 1, snap(1));
    expect(marker(getLiveSnapshot('t'))).toBe(2);
    putLiveSnapshot('t', 'e1', 3, snap(3));
    expect(marker(getLiveSnapshot('t'))).toBe(3);
  });

  it('a restarted room (new epoch) starts a new sequence', () => {
    putLiveSnapshot('t', 'e2', 1, snap(10));
    expect(marker(getLiveSnapshot('t'))).toBe(10);
    expect(marker(anyLiveSnapshot('cup'))).toBe(10);
    expect(anyLiveSnapshot('other')).toBeNull();
  });

  it('is dropped on socket close and on any local write', () => {
    dropLiveSnapshot('t');
    expect(getLiveSnapshot('t')).toBeNull();
    putLiveSnapshot('t', 'e2', 5, snap(5));
    invalidateLiveSnapshots();
    expect(getLiveSnapshot('t')).toBeNull();
  });

  it('without a slug answers null, even when exactly one snapshot is cached', () => {
    invalidateLiveSnapshots();
    putLiveSnapshot('t', 'e1', 1, snap(1));
    expect(anyLiveSnapshot()).toBeNull();
    expect(anyLiveSnapshot(null)).toBeNull();
    expect(anyLiveSnapshot('')).toBeNull();
  });

  it('with two tournaments in one tab, a slug only ever finds its own tournament', () => {
    invalidateLiveSnapshots();
    putLiveSnapshot('ta', 'e1', 1, snap(1, 'ta', 'alpha-cup'));
    putLiveSnapshot('tb', 'e1', 1, snap(2, 'tb', 'bravo-cup'));
    expect(marker(anyLiveSnapshot('alpha-cup'))).toBe(1);
    expect(marker(anyLiveSnapshot('bravo-cup'))).toBe(2);
    expect(anyLiveSnapshot()).toBeNull();
    // Bids are looked up by the auction id, never by "whichever snapshot is cached".
    expect(marker(liveSnapshotForAuction('auc-tb'))).toBe(2);
    expect(marker(liveSnapshotForAuction('auc-ta'))).toBe(1);
    expect(liveSnapshotForAuction('auc-other')).toBeNull();
    invalidateLiveSnapshots();
  });
});
