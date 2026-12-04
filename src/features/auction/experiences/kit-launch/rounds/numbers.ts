/**
 * Shirt numbers for the kit line-up (pure, unit tested in __tests__/numbers.test.ts).
 * A member's own jersey number wins, then the player's number (1..99); everyone else gets the
 * classic number for his line (GK 1, defenders 2-5, midfield 6 8 10 7, forwards 9 11), then the
 * lowest free number from 12. No two players share a number.
 */
import type { PlayerPosition } from '@/types/database.types';
import { lineOf, type Line } from '@/features/auction/rounds/formation';

const CLASSIC: Record<Line, number[]> = {
  GK: [1, 13, 23],
  DEF: [2, 3, 4, 5, 6, 12, 15],
  MID: [8, 10, 7, 6, 14, 16, 18],
  FWD: [9, 11, 7, 19, 17, 20],
};

const valid = (n: number | null | undefined): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 99;

export interface NumberedItem {
  id: string;
  jersey?: number | null;
  playerNumber?: number | null;
  position?: PlayerPosition | null;
}

export function shirtNumbers(items: readonly NumberedItem[]): Map<string, number> {
  const out = new Map<string, number>();
  const used = new Set<number>();
  // Own numbers first (jersey beats player number), in input order.
  for (const it of items) {
    const n = valid(it.jersey) ? it.jersey : valid(it.playerNumber) ? it.playerNumber : null;
    if (n != null && !used.has(n)) {
      out.set(it.id, n);
      used.add(n);
    }
  }
  for (const it of items) {
    if (out.has(it.id)) continue;
    let n = CLASSIC[lineOf(it.position)].find(c => !used.has(c));
    if (n == null) {
      n = 12;
      while (used.has(n) && n < 99) n++;
    }
    out.set(it.id, n);
    used.add(n);
  }
  return out;
}

/** One player's number for the pack opening (no squad context). */
export function packNumber(playerNumber: number | null | undefined, position: PlayerPosition | null | undefined): number {
  return valid(playerNumber) ? playerNumber : CLASSIC[lineOf(position)][0];
}
