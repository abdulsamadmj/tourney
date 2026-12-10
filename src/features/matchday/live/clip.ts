/**
 * Clip mode of the live dashboard (`/t/:slug/live?clip=…`): the page plays ONE moment on request,
 * for the WhatsApp updates (tools/wa-live), which open it in a portrait headless browser, record the
 * screen and mix the same sound cues and the narration line under it. So the clips are the big
 * screen's own moments, in the tournament's theme.
 *
 *   ?clip=ev:<matchId>:<eventId>   a match event's moment (goal, card, kick-off, half time, full time…)
 *   ?clip=stage:knockout           the knockout fixtures reveal, from its start
 *   ?clip=stage:completed          the champions board
 *   ?clip=next:<matchId>           "Up next": the next match, its kick-off time and turf
 *
 * Badminton tournaments (tournaments.sport = 'badminton'; BadmintonLiveScreen, docs/design/BADMINTON.md):
 *
 *   ?clip=ev:<matchId>:<eventId>   the event's moment: `kickoff` -> "Now on Court 1" (kind `bd_start`),
 *                                  a `custom` game event (data.badminton = 'game', not the last game)
 *                                  -> the game won (`bd_game`), `full_time` -> game and match with
 *                                  the winner, the score line and "Into the Semi-finals" / "Champion"
 *                                  (`bd_match`). Any other event: `missing`.
 *   ?clip=next:<matchId>           "Up next on Court N": both entries' players slam in, the time (`bd_next`)
 *   ?clip=round:<category>:<round> a category's round drawn, pairing by pairing (`bd_round`), e.g.
 *                                  `round:MS:2`; `missing` when that round has no matches
 *   ?clip=champion:<category>      the category's champions (`bd_champion`), e.g. `champion:XD`;
 *                                  `missing` until its final has a winner
 *
 * Same handshake for all of them; `kind` is the value in brackets. Every badminton moment reports
 * its own `endMs` and `state: 'done'` (no fixed-length recording), and `narration` is an English
 * line (never Malayalam).
 *
 * Handshake on `window.__clip`: `{ state: 'ready' }` once loaded; the recorder starts recording and
 * calls `window.__clipGo()`; the page then plays the moment and fills in `startedAt` (epoch ms),
 * `kind`, `impactMs`, `secondMs`, `endMs`, `cues` (absolute URLs, seconds from the impact) and
 * `narration` (the line the narrator would say, and when); `state: 'done'` once it has played.
 * Nothing is spoken or played out loud in clip mode, and the screen chrome is hidden.
 */
import { useEffect, useState } from 'react';
import type { MomentCue } from './cues';

export type ClipRequest =
  | { type: 'event'; matchId: string; eventId: string }
  | { type: 'stage'; stage: 'knockout' | 'completed' }
  | { type: 'next'; matchId: string }
  /** Badminton: a category's round drawn. */
  | { type: 'round'; category: string; round: number }
  /** Badminton: a category's champions. */
  | { type: 'champion'; category: string };

/** Parse `?clip=` (null: not clip mode). Pure. */
export function clipRequestOf(search: string): ClipRequest | null {
  let raw: string | null = null;
  try {
    raw = new URLSearchParams(search).get('clip');
  } catch {
    return null;
  }
  if (!raw) return null;
  const ev = /^ev:([^:]+):([^:]+)$/.exec(raw);
  if (ev) return { type: 'event', matchId: ev[1], eventId: ev[2] };
  const nx = /^next:([^:]+)$/.exec(raw);
  if (nx) return { type: 'next', matchId: nx[1] };
  const st = /^stage:(knockout|completed)$/.exec(raw);
  if (st) return { type: 'stage', stage: st[1] as 'knockout' | 'completed' };
  const rd = /^round:([^:]+):(\d+)$/.exec(raw);
  if (rd && Number(rd[2]) >= 1) return { type: 'round', category: rd[1], round: Number(rd[2]) };
  const ch = /^champion:([^:]+)$/.exec(raw);
  if (ch) return { type: 'champion', category: ch[1] };
  return null;
}

export const CLIP: ClipRequest | null = typeof window === 'undefined' ? null : clipRequestOf(window.location.search);

export interface ClipInfo {
  state: 'loading' | 'ready' | 'playing' | 'done' | 'missing';
  /** Epoch ms the moment started. */
  startedAt?: number;
  kind?: string;
  impactMs?: number;
  secondMs?: number;
  endMs?: number;
  cues?: (MomentCue & { url: string })[];
  narration?: { text: string; delayMs: number } | null;
  /** Sound the page rendered itself (the knockout reveal's score): a WAV, base64, from `startedAt`. */
  audio?: { wav: string; at: number } | null;
  /** The page is still rendering `audio`. */
  audioPending?: boolean;
}

type ClipWindow = Window & { __clip?: ClipInfo; __clipGo?: () => void };

/** Merge into `window.__clip` (no-op outside clip mode). */
export function clipState(patch: Partial<ClipInfo>): void {
  if (!CLIP || typeof window === 'undefined') return;
  const w = window as ClipWindow;
  w.__clip = { ...(w.__clip ?? { state: 'loading' }), ...patch };
}

let goAt: number | null = null;
const goListeners = new Set<() => void>();
if (CLIP && typeof window !== 'undefined') {
  clipState({ state: 'loading' });
  (window as ClipWindow).__clipGo = () => {
    if (goAt !== null) return;
    goAt = Date.now();
    goListeners.forEach(l => l());
  };
}

/** Epoch ms the recorder said go (null: not yet, or not clip mode). */
export function useClipGo(): number | null {
  const [at, setAt] = useState(goAt);
  useEffect(() => {
    if (!CLIP || goAt !== null) return;
    const l = () => setAt(goAt);
    goListeners.add(l);
    return () => {
      goListeners.delete(l);
    };
  }, []);
  return at;
}

/** Absolute URL of a site path (`assets/sfx/…`). */
export const siteUrl = (path: string) => new URL((import.meta.env.BASE_URL || '/').replace(/\/?$/, '/') + path, window.location.origin).href;
