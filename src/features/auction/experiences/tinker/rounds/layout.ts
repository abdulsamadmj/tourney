/**
 * Pure geometry for the Tinker squad reveal (unit tested in __tests__/layout.test.ts).
 * Stage: the schematic sheet on the left with one column per line (gk, def, mid, fwd), the parts
 * tray (bench) on the right. Phone: one row per line (fwd on top), the tray as the last row.
 */
import { useEffect, useState } from 'react';
import { revealBeats, revealElapsed, type RevealPlan } from '@/features/auction/rounds/timing';
import { currentTurnTeam } from '@/features/auction/rounds/contract';
import { pickKey } from '@/features/auction/rounds/picks';
import type { RandomiserPick, RandomiserRoundState, Team } from '@/types/database.types';
import { stageClearTimeout, stageNow, stagePerfNow, stageTimeout } from '../../../live/stageClock';

/** Part card: width / height (4:5 photo plus the name strip). */
export const PART_ASPECT = 0.74;

export interface PartSizes {
  /** Starter card height (px). */
  cardH: number;
  /** Bench card height (px). */
  benchH: number;
  /** Bench grid columns. */
  benchCols: number;
}

/**
 * Card sizes that fit `lineCounts` (players per line, empty lines ignored) and `bench` cards in
 * a `vw` x `vh` viewport, leaving the sheet's margins, the title row and the gaps empty.
 */
export function partSizes(variant: 'stage' | 'phone', vw: number, vh: number, lineCounts: number[], bench: number): PartSizes {
  const lines = Math.max(1, lineCounts.filter(n => n > 0).length);
  const most = Math.max(1, ...lineCounts);
  if (variant === 'stage') {
    const bodyH = vh * 0.74;
    const labelH = Math.max(18, vh * 0.04);
    const gap = Math.max(12, vh * 0.022);
    const pitchW = vw * (bench ? 0.68 : 0.9);
    const colW = pitchW / lines;
    const byH = (bodyH - labelH - gap * (most - 1)) / most;
    const byW = (colW * 0.74) / PART_ASPECT;
    const cardH = Math.max(40, Math.min(byH, byW, vh * 0.3));
    const benchCols = bench <= 3 ? 1 : 2;
    const benchRows = Math.max(1, Math.ceil(bench / benchCols));
    const benchW = vw * 0.17;
    const benchH = Math.max(36, Math.min((bodyH - labelH - gap * (benchRows - 1)) / benchRows, (benchW / benchCols - gap) / PART_ASPECT, cardH * 0.9));
    return { cardH: Math.floor(cardH), benchH: Math.floor(benchH), benchCols };
  }
  const headH = Math.max(92, vh * 0.13);
  const benchBand = bench ? Math.max(84, vh * 0.15) : 0;
  const gap = Math.max(8, vh * 0.016);
  const bodyH = vh - headH - benchBand - vh * 0.12;
  const usableW = vw - 32;
  const byW = (usableW - gap * (most - 1)) / most / PART_ASPECT;
  const byH = (bodyH - gap * (lines - 1)) / lines;
  const cardH = Math.max(40, Math.min(byW, byH, vh * 0.2));
  const benchH = bench ? Math.max(36, Math.min(benchBand - 22, (usableW - gap * (bench - 1)) / bench / PART_ASPECT, cardH * 0.85)) : 0;
  return { cardH: Math.floor(cardH), benchH: Math.floor(benchH), benchCols: Math.max(1, bench) };
}

/**
 * The reveal clock (same contract as the shared SquadReveal): `t` is ms since the reveal started,
 * advanced at every beat of the shared revealPlan; `mountT` is where this viewer joined.
 */
export function useRevealClock(startedAt: number, plan: RevealPlan): { t: number; mountT: number } {
  const [clock, setClock] = useState(() => {
    const t = revealElapsed(startedAt, stageNow());
    return { t, mountT: t, startedAt };
  });
  useEffect(() => {
    const t0 = revealElapsed(startedAt, stageNow());
    const anchor = stagePerfNow() - t0;
    setClock({ t: t0, mountT: t0, startedAt });
    const timers = revealBeats(plan, t0).map(b =>
      stageTimeout(() => setClock(c => (c.startedAt === startedAt ? { ...c, t: Math.max(c.t, b) } : c)), b - (stagePerfNow() - anchor))
    );
    return () => timers.forEach(x => stageClearTimeout(x));
  }, [startedAt, plan]);
  return { t: clock.t, mountT: clock.mountT };
}

/** "Pack 5 of 14" -> "05": the kit number printed on the box. */
export function kitNumber(seq: number): string {
  return String(Math.max(0, Math.floor(seq))).padStart(2, '0');
}

export interface BoardCounts {
  /** Squad size as the board shows it (picks still queued for their pack opening are not counted yet). */
  filled: (teamId: string) => number;
  openOf: (teamId: string) => number;
  /** The team after the one on turn that still has open slots. */
  nextId: string | null;
  /** Players left in the pot (unsold plus queued picks not yet shown). */
  left: number;
  /** Picks already shown, newest first. */
  shown: RandomiserPick[];
}

/** Randomiser board numbers, hiding picks whose pack opening has not played yet. */
export function boardCounts(
  live: { teamsById: Record<string, Pick<Team, 'members'> | undefined>; unsold: readonly unknown[] },
  state: RandomiserRoundState,
  queued: readonly string[],
  maxSquad: number
): BoardCounts {
  const waiting = new Set(queued);
  const shown = state.picks.filter(p => !waiting.has(pickKey(state, p))).sort((a, b) => b.seq - a.seq);
  const hidden = state.picks.filter(p => waiting.has(pickKey(state, p)));
  const filled = (id: string) => {
    const ids = new Set((live.teamsById[id]?.members ?? []).map(m => m.player_id));
    return ids.size - hidden.filter(p => p.team_id === id && ids.has(p.player_id)).length;
  };
  const openOf = (id: string) => Math.max(0, maxSquad - filled(id));
  const turnId = currentTurnTeam(state);
  let nextId: string | null = null;
  if (turnId) {
    const n = state.order.length;
    for (let k = 1; k <= n; k++) {
      const id = state.order[(state.turn + k) % n];
      if (id !== turnId && openOf(id) > 0) {
        nextId = id;
        break;
      }
    }
  }
  return { filled, openOf, nextId, left: live.unsold.length + hidden.length, shown };
}
