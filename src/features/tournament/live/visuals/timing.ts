/**
 * Timeline of one draw pick (ms), shared by the group and knockout reveals. Pure, unit tested.
 *
 *   shake  the pot shakes, the balls tumble
 *   pick   a ball rises out and is held (suspense ticks)
 *   open   it opens: crest and name, the team's colours flood the stage
 *   slot   the slot is drawn ("GROUP A · POSITION 3"), or "AUTOMATICALLY TO GROUP B"
 *   fly    the crest flies to its slot on the board (the show fades to the board)
 *   land   the hit: flash, shake, SFX, haptics; onDone shortly after
 */

export const DRAW_STEPS = ['shake', 'pick', 'open', 'slot', 'fly', 'land'] as const;
export type DrawStep = (typeof DRAW_STEPS)[number];

export interface DrawPlan {
  at: Record<DrawStep, number>;
  /** onDone fires here. */
  end: number;
}

/**
 * ~4.2 s with motion (a forced pick skips most of the suspense: ~3.2 s). Reduced motion: straight
 * to the result (crest, name and slot together), held 1.8 s, then the board.
 */
export function drawPlan(reduced: boolean, forced = false): DrawPlan {
  if (reduced) return { at: { shake: 0, pick: 0, open: 0, slot: 0, fly: 1800, land: 1800 }, end: 2100 };
  if (forced) return { at: { shake: 0, pick: 350, open: 900, slot: 1400, fly: 2350, land: 2850 }, end: 3200 };
  return { at: { shake: 0, pick: 950, open: 1750, slot: 2400, fly: 3250, land: 3750 }, end: 4150 };
}

export function drawStepAt(plan: DrawPlan, t: number): DrawStep {
  let s: DrawStep = 'shake';
  for (const k of DRAW_STEPS) if (t >= plan.at[k]) s = k;
  return s;
}

export const drawAtLeast = (s: DrawStep, min: DrawStep) => DRAW_STEPS.indexOf(s) >= DRAW_STEPS.indexOf(min);
