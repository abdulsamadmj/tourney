import type { Lineup } from '@/lib/matchday/contract';

/**
 * A team's lineup on a vertical pitch (read-only), for match pages and the live match screen.
 * STUB: replaced by the lineup work (players placed freely at x/y, photo or monogram, name; bench).
 */
export interface LineupPitchProps {
  lineup: Lineup | null;
  players: Record<string, { id: string; name: string; photo_url?: string | null; jersey_number?: number | null }>;
  teamColor?: string | null;
  variant?: 'stage' | 'phone' | 'page';
  /** Mirror vertically (the away side on a shared pitch). */
  flip?: boolean;
}

export function LineupPitch({ lineup, players }: LineupPitchProps) {
  if (!lineup) return null;
  return (
    <ul>
      {lineup.starters.map(s => (
        <li key={s.player_id}>{players[s.player_id]?.name ?? '?'}</li>
      ))}
    </ul>
  );
}
