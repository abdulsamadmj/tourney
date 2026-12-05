/**
 * Pit Wall rounds: pure helpers (unit tested in __tests__/util.test.ts).
 */
import type { PackStep } from '../../../rounds/timing';

/** Stationary time on the pit board: seconds with two decimals ("3.65"), never negative. */
export function fmtStop(ms: number): string {
  return (Math.max(0, ms) / 1000).toFixed(2);
}

/** Grid slot label: "P1", "P12". */
export const slot = (i: number) => `P${i + 1}`;

/** Lights lit at `ms` after the sequence starts: one every `every` ms, five in all. */
export function litAt(ms: number, every = 160): number {
  if (ms < 0) return 0;
  return Math.min(5, Math.floor(ms / every) + 1);
}

/**
 * The team-radio caption for a pack beat (upper case, short, no stats): the pit wall calls the
 * stop, then the position, the team, and the player.
 */
export function packRadio(step: PackStep, p: { surname: string; posWord: string; team: string }): { from: string; text: string } {
  switch (step) {
    case 'drop':
    case 'charge':
      return { from: 'Pit wall', text: 'Box box. Box box.' };
    case 'position':
      return { from: 'Pit wall', text: `It's a ${p.posWord.toLowerCase()}.` };
    case 'flood':
      return { from: 'Pit wall', text: `Into the ${p.team} box.` };
    case 'flip':
    case 'land':
      return { from: p.team, text: `${p.surname} is in. Get in there!` };
  }
}
