import { describe, expect, it } from 'vitest';
import { anyLiveSnapshot, dropLiveSnapshot, getLiveSnapshot, invalidateLiveSnapshots, putLiveSnapshot, type LiveSnapshot } from '../lib/cloudflare/liveCache';

const snap = (n: number) => ({ tournament: { id: 't', slug: 'cup' }, bids: [], bidLimit: 30, marker: n }) as unknown as LiveSnapshot;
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
});
