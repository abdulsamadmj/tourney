import { useEffect, useMemo, useRef } from 'react';
import { claimOnce, playSfx, resolveSfxPack, sfxEngine, type SfxPack } from '@/lib/sfx';
import type { AuctionEvent, LiveAuctionState } from './types';
import { OVERLAY_RULES } from './useEventQueue';
import { stageNow, useStageClock } from './stageClock';

/** Minimum gap between burst sounds (ms). */
const BURST_THROTTLE_MS = 110;

/** Content-derived key so the same cue never plays twice (StrictMode, remounts, two hosts). */
export function eventCueKey(ev: AuctionEvent): string {
  switch (ev.type) {
    case 'bid':
      return `bid:${ev.bid.id}`;
    case 'sold':
      return `sold:${ev.player.id}:${ev.price}`;
    case 'unsold':
      return `unsold:${ev.player.id}`;
    case 'nominated':
      return `nom:${ev.player.id}:${ev.auctionPlayer?.id ?? ''}`;
    case 'status':
      return `status:${ev.from}>${ev.to}:${Math.round(ev.at / 1000)}`;
  }
}

/**
 * Calls `onSecond(n)` once per whole second for n = `from`..1 as the clock at `endsAt` runs out
 * (and `onEnd` at zero). Timeouts, not polling; rescheduled when `endsAt` changes; nothing fires
 * while `active` is false. Seconds are the stage clock's (./stageClock): the replay's speed, and
 * nothing fires while it is paused.
 */
export function useLastSeconds(
  endsAt: number | null,
  active: boolean,
  onSecond: (secondsLeft: number) => void,
  onEnd?: () => void,
  from = 5
) {
  const cb = useRef({ onSecond, onEnd });
  cb.current = { onSecond, onEnd };
  const clock = useStageClock();
  useEffect(() => {
    if (!active || endsAt == null || clock.frozenAt != null) return;
    const rate = clock.rate > 0 ? clock.rate : 1;
    const timers: number[] = [];
    const now = stageNow();
    for (let s = from; s >= 1; s--) {
      const at = endsAt - (s * 1000) / rate;
      if (at < now - 120) continue;
      timers.push(window.setTimeout(() => cb.current.onSecond(s), Math.max(0, at - now)));
    }
    if (endsAt >= now - 120) timers.push(window.setTimeout(() => cb.current.onEnd?.(), Math.max(0, endsAt - now)));
    return () => timers.forEach(t => window.clearTimeout(t));
  }, [endsAt, active, from, clock]);
}

export interface UseAuctionSfxOptions {
  /** Default true. */
  enabled?: boolean;
}

/**
 * Central auction sound wiring (used by AuctionOverlayHost, so every experience gets it):
 * plays the experience's pack (merged over the default) for bid / burst / sold / unsold /
 * nominated / pause / resume events and a tick per second in the last 5s of the bid clock.
 * Events present on mount are not replayed; bursts are throttled; every cue is fired once.
 */
export function useAuctionSfx(live: LiveAuctionState, custom?: Partial<SfxPack> | null, options: UseAuctionSfxOptions = {}) {
  const enabled = options.enabled ?? true;
  const pack = useMemo(() => resolveSfxPack(custom), [custom]);
  const packRef = useRef(pack);
  packRef.current = pack;
  const lastSeq = useRef<number | null>(null);
  const bidTimes = useRef<number[]>([]);
  const lastBurstAt = useRef(0);

  useEffect(() => {
    sfxEngine().install();
  }, []);

  const { events } = live;
  useEffect(() => {
    const maxSeq = events.length ? events[events.length - 1].seq : 0;
    if (lastSeq.current === null) {
      lastSeq.current = maxSeq;
      return;
    }
    const fresh = events.filter(e => e.seq > (lastSeq.current ?? 0));
    lastSeq.current = Math.max(lastSeq.current, maxSeq);
    if (!enabled || !fresh.length) return;
    const p = packRef.current;
    // When a batch ends in a ceremony, the ceremony is the sound: skip the bids it swallowed.
    const hasCeremony = fresh.some(e => e.type === 'sold' || e.type === 'unsold');
    for (const ev of fresh) {
      if (!claimOnce(eventCueKey(ev))) continue;
      switch (ev.type) {
        case 'bid': {
          bidTimes.current = [...bidTimes.current, ev.at].filter(t => ev.at - t <= OVERLAY_RULES.burstWindowMs);
          const burst = bidTimes.current.length;
          if (hasCeremony) break;
          if (burst >= OVERLAY_RULES.burstThreshold) {
            const now = Date.now();
            if (now - lastBurstAt.current < BURST_THROTTLE_MS) break;
            lastBurstAt.current = now;
            if (p.burst) playSfx(p, 'burst', burst);
            else playSfx(p, 'bid', { amount: ev.amount, delta: ev.delta, burst, isFirst: ev.previousTeam == null, leadChange: ev.previousTeam != null && ev.previousTeam.id !== ev.team?.id });
          } else {
            playSfx(p, 'bid', { amount: ev.amount, delta: ev.delta, burst, isFirst: ev.previousTeam == null, leadChange: ev.previousTeam != null && ev.previousTeam.id !== ev.team?.id });
          }
          break;
        }
        case 'sold':
          playSfx(p, 'sold', { price: ev.price });
          break;
        case 'unsold':
          playSfx(p, 'unsold');
          break;
        case 'nominated':
          playSfx(p, 'nominate');
          break;
        case 'status':
          if (ev.to === 'paused') playSfx(p, 'pause');
          else if (ev.from === 'paused' && ev.to === 'active') playSfx(p, 'resume');
          break;
      }
    }
  }, [events, enabled]);

  const endsAt = live.timerEndsAt;
  const running = enabled && live.auction?.status === 'active' && !!live.currentPlayer;
  useLastSeconds(
    endsAt,
    running,
    s => {
      if (claimOnce(`tick:${endsAt}:${s}`, 3000)) playSfx(packRef.current, 'tick', s);
    },
    () => {
      if (claimOnce(`tend:${endsAt}`, 3000)) playSfx(packRef.current, 'timerEnd');
    }
  );

  return pack;
}
