/**
 * The lineup reveal (MatchPitch `reveal`): like the squad reveal, each team in turn: its crest big
 * on its half, then its players drop onto their spots one by one, home first. One plan drives the
 * animation (CSS delays) and the sound cues (the WhatsApp clips mix them: cues.ts lineupRevealCues),
 * so every landing has its slam. Pure.
 */
export const REVEAL_CREST_MS = 950;
export const REVEAL_STEP_MS = 260;
const TEAM_GAP_MS = 350;
/** Held on the full court after the last player lands. */
export const REVEAL_HOLD_MS = 2200;

export interface RevealPlan {
  home: { crestAt: number; players: number[] };
  away: { crestAt: number; players: number[] };
  /** When the last player has landed (ms from the start). */
  end: number;
}

export function revealPlan(nHome: number, nAway: number): RevealPlan {
  let t = 0;
  const side = (n: number) => {
    const crestAt = t;
    const players = Array.from({ length: n }, (_, i) => crestAt + REVEAL_CREST_MS + i * REVEAL_STEP_MS);
    t = (players.at(-1) ?? crestAt + REVEAL_CREST_MS) + REVEAL_STEP_MS + TEAM_GAP_MS;
    return { crestAt, players };
  };
  const home = side(nHome);
  const away = side(nAway);
  return { home, away, end: t - TEAM_GAP_MS };
}
