import { describe, expect, it } from 'vitest';
import { matchPhotos, playerSlug } from '../lib/import/photoMatch';

const players = [
  { id: 'a', full_name: 'Asha Kumar', player_number: 7 },
  { id: 'b', full_name: 'José Álvarez', player_number: 10 },
  { id: 'c', full_name: 'Sam Lee', player_number: 10 },
  { id: 'd', full_name: 'Sam Lee', player_number: 4 },
];

describe('bulk photo matching', () => {
  it('matches by slug, full name (any case/punctuation, accents folded) and unique number', () => {
    expect(playerSlug('José Álvarez')).toBe('jose-alvarez');
    const r = matchPhotos(['asha-kumar.jpg', 'JOSE ALVAREZ.PNG', '04.webp'], players);
    expect(r).toEqual([
      { status: 'matched', playerId: 'a', by: 'slug' },
      { status: 'matched', playerId: 'b', by: 'slug' },
      { status: 'matched', playerId: 'd', by: 'number' },
    ]);
  });

  it('refuses ambiguous names and numbers, unknown files, and second files for one player', () => {
    const r = matchPhotos(['sam-lee.jpg', '10.jpg', 'nobody.jpg', '7.jpg', 'Asha_Kumar.jpeg'], players);
    expect(r.map(x => x.status)).toEqual(['unmatched', 'unmatched', 'unmatched', 'matched', 'duplicate']);
  });
});
