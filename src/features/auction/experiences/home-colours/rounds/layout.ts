/**
 * Pure helpers for the Home Colours rounds (unit tested in __tests__/layout.test.ts): terrace board
 * geometry, the reveal clock (shared revealPlan beats) and the randomiser board numbers.
 */
import { useEffect, useState } from 'react';
import { revealBeats, revealElapsed, type RevealPlan } from '@/features/auction/rounds/timing';
import { currentTurnTeam } from '@/features/auction/rounds/contract';
import { pickKey } from '@/features/auction/rounds/picks';
import type { RandomiserPick, RandomiserRoundState, Team } from '@/types/database.types';
import { stageClearTimeout, stageNow, stagePerfNow, stageTimeout } from '../../../live/stageClock';

/** Card: width / height. */
export const CARD_ASPECT = 0.74;

export interface StandSizes {
  cardH: number;
  benchH: number;
  benchCols: number;
}

/**
 * Card sizes for the terrace board. Stage: one full-height column band per line (gk, def, mid,
 * fwd) and a bench column on the right; phone: one row band per line (fwd on top) and the bench
 * as the last band.
 */
export function standSizes(variant: 'stage' | 'phone', vw: number, vh: number, lineCounts: number[], bench: number): StandSizes {
  const lines = Math.max(1, lineCounts.filter(n => n > 0).length);
  const most = Math.max(1, ...lineCounts);
  if (variant === 'stage') {
    const bodyH = vh * 0.84 - Math.max(40, vh * 0.06);
    const gap = Math.max(10, vh * 0.022);
    const colW = (vw * (bench ? 0.83 : 1)) / lines;
    const byH = (bodyH - gap * (most + 1)) / most;
    const byW = (colW * 0.78) / CARD_ASPECT;
    const cardH = Math.max(40, Math.min(byH, byW, vh * 0.3));
    const benchCols = bench <= 3 ? 1 : 2;
    const benchRows = Math.max(1, Math.ceil(bench / benchCols));
    const benchW = vw * 0.17;
    const benchH = Math.max(36, Math.min((bodyH - gap * (benchRows + 1)) / benchRows, (benchW / benchCols - gap * 1.5) / CARD_ASPECT, cardH * 0.9));
    return { cardH: Math.floor(cardH), benchH: Math.floor(benchH), benchCols };
  }
  const headH = Math.max(88, vh * 0.12);
  const rows = lines + (bench ? 1 : 0);
  const gap = Math.max(6, vh * 0.01);
  const bandH = (vh - headH) / rows;
  const usableW = vw - 24;
  const byW = (usableW - gap * (most - 1)) / most / CARD_ASPECT;
  const cardH = Math.max(40, Math.min(byW, bandH - gap * 2 - 4, vh * 0.2));
  const benchH = bench ? Math.max(36, Math.min(bandH - gap * 2 - 14, (usableW - gap * (bench - 1)) / bench / CARD_ASPECT, cardH * 0.9)) : 0;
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
