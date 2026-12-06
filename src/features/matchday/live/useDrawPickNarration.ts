import { useEffect } from 'react';
import type { DrawState } from '@/lib/tournament/format/contract';
import { emitNarration } from '@/lib/announcer/matchNarration';
import { drawPlan } from '@/features/tournament/live/visuals/timing';
import { groupPickInfo, isGroupDraw, isGroupPick, knockoutPickInfo, tieName, isKnockoutDraw, type AnyDrawPick } from '@/features/tournament/live/visuals/model';

/** The slot a pick goes to, as the narrator says it: "Group A", "Semi-final 1". */
export function drawSlotText(pick: AnyDrawPick): string {
  return isGroupPick(pick) ? `Group ${pick.group_name}` : tieName(pick.tie);
}

/**
 * Narrates the draw reveal playing (TournamentStage's queue head) as its ball opens on the team:
 * "Red Titans… into Group A!". The narrator (useMatchNarration) claims each pick once.
 */
export function useDrawPickNarration(head: { key: string; pick: AnyDrawPick; state: DrawState } | null, reducedMotion: boolean): void {
  const key = head?.key ?? null;
  useEffect(() => {
    if (!head) return;
    const { state, pick } = head;
    let forced = false;
    try {
      forced = isGroupDraw(state) && isGroupPick(pick) ? groupPickInfo(state, pick).forced : isKnockoutDraw(state) && !isGroupPick(pick) ? knockoutPickInfo(state, pick).forced : false;
    } catch {
      /* timing only */
    }
    const at = drawPlan(reducedMotion, forced).at.open;
    const t = window.setTimeout(() => emitNarration({ kind: 'draw_pick', team_id: head.pick.team_id, slot: drawSlotText(head.pick) }), at);
    return () => window.clearTimeout(t);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
}
