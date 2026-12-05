/**
 * Timelines for the pack opening and the squad reveal (ms). Pure, unit tested
 * (rounds/__tests__/timing.test.ts).
 */

/* ------------------------------------------------------------------ pack opening */

export const PACK_STEPS = ['drop', 'charge', 'position', 'flood', 'flip', 'land'] as const;
export type PackStep = (typeof PACK_STEPS)[number];

export interface PackPlan {
  /** When each beat starts (ms after mount). */
  at: Record<PackStep, number>;
  /** onDone fires here. */
  end: number;
}

/** ~5.4 s with motion, ~4.2 s of fades with reduced motion. */
export function packPlan(reduced: boolean): PackPlan {
  return reduced
    ? { at: { drop: 0, charge: 300, position: 700, flood: 1200, flip: 1700, land: 2500 }, end: 4200 }
    : { at: { drop: 0, charge: 550, position: 1350, flood: 2050, flip: 2700, land: 3650 }, end: 5400 };
}

export function packStepAt(plan: PackPlan, t: number): PackStep {
  let s: PackStep = 'drop';
  for (const k of PACK_STEPS) if (t >= plan.at[k]) s = k;
  return s;
}

export const packAtLeast = (s: PackStep, min: PackStep) => PACK_STEPS.indexOf(s) >= PACK_STEPS.indexOf(min);

/* ------------------------------------------------------------------ squad reveal */

export interface RevealPlan {
  /** Team intro (crest, name, colour wash) ends here. */
  introEnd: number;
  /** A card's flight time before it slams into its slot. */
  flight: number;
  /** Impact time of each card (reveal order), ms after the start. */
  impacts: number[];
  /** Final lockup (team name + full squad + roar). */
  lockup: number;
  /** Everything has settled: the reveal is idle on its end state. */
  settled: number;
}

/**
 * The reveal timeline for `count` cards. The gap between slams shrinks (1.15 s → 0.38 s) so the
 * cadence quickens; 10 players ≈ 11 s to the lockup. Reduced motion: shorter intro, even 0.5 s fades.
 */
export function revealPlan(count: number, reduced: boolean): RevealPlan {
  const n = Math.max(0, Math.floor(count));
  const introEnd = reduced ? 1300 : 2600;
  const flight = reduced ? 300 : 680;
  const impacts: number[] = [];
  let t = introEnd + flight;
  for (let i = 0; i < n; i++) {
    if (i > 0) t += reduced ? 500 : Math.max(380, Math.round(1150 * Math.pow(0.86, i - 1)));
    impacts.push(t);
  }
  const last = impacts.length ? impacts[impacts.length - 1] : introEnd;
  const lockup = last + (reduced ? 600 : 1000);
  return { introEnd, flight, impacts, lockup, settled: lockup + (reduced ? 1200 : 2800) };
}

export type RevealPhase = 'intro' | 'players' | 'lockup';

export interface RevealMoment {
  phase: RevealPhase;
  /** Cards that have slammed into their slot. */
  landed: number;
  /** Index of the card in the air (null when none). */
  flying: number | null;
}

export function revealMomentAt(plan: RevealPlan, t: number): RevealMoment {
  const landed = plan.impacts.filter(x => x <= t).length;
  const next = plan.impacts[landed];
  const flying = next !== undefined && t >= next - plan.flight && t >= plan.introEnd ? landed : null;
  const phase: RevealPhase = t >= plan.lockup ? 'lockup' : t >= plan.introEnd ? 'players' : 'intro';
  return { phase, landed, flying };
}

/**
 * Where a viewer should be in a reveal that started at `startedAt` (server time, epoch ms).
 * Up to `graceMs` late (network, a slightly fast clock) plays from the start; later joiners land
 * mid-sequence; a start in the future (a slow clock) plays from the start.
 */
export function revealElapsed(startedAt: number, now: number, graceMs = 1500): number {
  if (!Number.isFinite(startedAt)) return 0;
  const e = now - startedAt;
  return e <= graceMs ? 0 : e;
}

/** Every beat (ms) after `from` at which the reveal's rendering changes, ascending. */
export function revealBeats(plan: RevealPlan, from: number): number[] {
  const beats = new Set<number>([plan.introEnd, plan.lockup, plan.settled]);
  for (const t of plan.impacts) {
    beats.add(t);
    beats.add(Math.max(plan.introEnd, t - plan.flight));
  }
  return [...beats].filter(t => t > from).sort((a, b) => a - b);
}
