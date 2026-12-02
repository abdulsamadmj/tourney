/**
 * Match bulk-uploaded photo files to players by file name. Tried in order:
 *   1. player slug:      "asha-kumar.jpg"       (full name, lowercased, non-alphanumerics -> "-")
 *   2. full name:        "Asha Kumar.png"       (case and spacing/punctuation insensitive: same as 1)
 *   3. player number:    "07.webp" / "7.jpg"     (only when exactly one player has that number)
 * Suffixes like "asha-kumar (1).jpg" or "asha-kumar_final.jpg" are not guessed at: rename
 * the file. A player matched by two files is flagged, and only the first is used.
 */
export interface PhotoMatchPlayer {
  id: string;
  full_name: string;
  player_number: number | null;
}

export type PhotoMatch =
  | { status: 'matched'; playerId: string; by: 'slug' | 'number' }
  | { status: 'unmatched'; reason: string }
  | { status: 'duplicate'; playerId: string; reason: string };

export const playerSlug = (name: string) =>
  name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)+/g, '');

export const fileStem = (filename: string) => filename.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '');

export function matchPhotos(filenames: string[], players: PhotoMatchPlayer[]): PhotoMatch[] {
  const bySlug = new Map<string, string[]>();
  const byNumber = new Map<number, string[]>();
  for (const p of players) {
    const s = playerSlug(p.full_name);
    bySlug.set(s, [...(bySlug.get(s) ?? []), p.id]);
    if (p.player_number !== null) byNumber.set(p.player_number, [...(byNumber.get(p.player_number) ?? []), p.id]);
  }
  const used = new Set<string>();
  return filenames.map((name): PhotoMatch => {
    const stem = fileStem(name);
    const slug = playerSlug(stem);
    let hit: { id: string; by: 'slug' | 'number' } | null = null;
    const slugIds = bySlug.get(slug);
    if (slugIds?.length === 1) hit = { id: slugIds[0], by: 'slug' };
    else if (slugIds && slugIds.length > 1) return { status: 'unmatched', reason: `${slugIds.length} players share this name; name the file by player number` };
    else if (/^\d{1,3}$/.test(stem.trim())) {
      const ids = byNumber.get(Number(stem.trim()));
      if (ids?.length === 1) hit = { id: ids[0], by: 'number' };
      else if (ids && ids.length > 1) return { status: 'unmatched', reason: `${ids.length} players wear number ${Number(stem)}; name the file by player name` };
    }
    if (!hit) return { status: 'unmatched', reason: 'No player with this name or number' };
    if (used.has(hit.id)) return { status: 'duplicate', playerId: hit.id, reason: 'Another file already matches this player' };
    used.add(hit.id);
    return { status: 'matched', playerId: hit.id, by: hit.by };
  });
}
