/**
 * Pit Wall tournament: pure helpers (unit tested in __tests__/util.test.ts).
 */
import type { DrawStep } from '@/features/tournament/live/visuals/timing';

/** "P3" for a group position / grid slot. */
export const pSlot = (n: number) => `P${n}`;

/** Two-digit counter ("04"). */
export const two = (n: number) => String(Math.max(0, Math.floor(n))).padStart(2, '0');

/**
 * The team radio for one draw beat (upper case on screen, short, no stats): race control mixes the
 * pot and holds the ball, the pit wall reads the team, then calls the box ("Box box. Group B, P4"),
 * and the team confirms.
 */
export function drawRadio(
  step: DrawStep,
  p: { team: string; slotMain: string; slotSub: string; forced: boolean; kicker: string | null },
): { from: string; text: string } {
  switch (step) {
    case 'shake':
      return { from: 'Race control', text: p.forced ? 'Last one in the pot.' : 'Pot is mixing.' };
    case 'pick':
      return { from: 'Race control', text: 'Ball is out. Hold, hold.' };
    case 'open':
      return { from: 'Pit wall', text: `It's ${p.team}.` };
    case 'slot':
      return { from: 'Pit wall', text: p.forced && p.kicker ? `${p.kicker}.` : `Box box. ${p.slotMain}, ${p.slotSub}.` };
    case 'fly':
    case 'land':
      return { from: p.team, text: `Copy. ${p.slotMain}, ${p.slotSub}.` };
  }
}

/** Teams in the pot when pick `seq` was drawn: what is left now plus every pick from `seq` on. */
export function potBefore(left: string[], picks: { seq: number; team_id: string }[], seq: number): string[] {
  const back = picks.filter(p => p.seq >= seq).sort((a, b) => a.seq - b.seq).map(p => p.team_id);
  const seen = new Set<string>();
  return [...back, ...left].filter(id => (seen.has(id) ? false : (seen.add(id), true)));
}

/** Deterministic shuffle of `ids` for frame `frame` (the pot rows scrambling on the shake). */
export function scramble<T>(ids: readonly T[], frame: number): T[] {
  const out = [...ids];
  let s = (frame + 1) * 2654435761;
  for (let i = out.length - 1; i > 0; i--) {
    s = (s * 1103515245 + 12345) >>> 0;
    const j = s % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
