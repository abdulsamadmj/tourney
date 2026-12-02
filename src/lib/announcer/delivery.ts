/**
 * Delivery by intensity (pure, design 4.2): tempo and "lean in" come from the playback side, so
 * every rendered Kokoro clip is reused (clips are keyed by voice, speed and text; no new speeds).
 *
 *  - playbackRate 1.00 → 1.06 (about one semitone at the cap; `pitchLift` off keeps 1.00)
 *  - pause between joined clip parts 60 → 25ms
 *  - presence EQ up and room send down as the fight tightens (the voice comes closer, not louder)
 *  - SFX duck a little deeper
 *  - hush (the room went quiet after a fight): slower, airier, more room
 *
 * Values are interpolated from `heat` between per-level anchors; the bid throttle is per level.
 * `null` (intensity off) gives today's values exactly.
 */
import type { IntensityLevel } from '@/features/auction/live/intensity';

export interface DeliveryPoint {
  /** AudioBufferSourceNode.playbackRate. */
  rate: number;
  /** Pause between joined clip parts (ms). */
  partGapMs: number;
  /** Presence EQ gain at 3.2kHz (dB). */
  presenceDb: number;
  /** Room send. */
  wet: number;
  /** SFX master while a line speaks. */
  duck: number;
}

export const DELIVERY: Record<IntensityLevel | 'hush', DeliveryPoint> = {
  calm: { rate: 1, partGapMs: 60, presenceDb: 3.5, wet: 0.16, duck: 0.45 },
  building: { rate: 1.02, partGapMs: 50, presenceDb: 4, wet: 0.14, duck: 0.45 },
  heated: { rate: 1.04, partGapMs: 35, presenceDb: 4.75, wet: 0.11, duck: 0.4 },
  frenzy: { rate: 1.06, partGapMs: 25, presenceDb: 5.5, wet: 0.09, duck: 0.35 },
  hush: { rate: 0.97, partGapMs: 140, presenceDb: 3, wet: 0.2, duck: 0.5 },
};

/** Heat at which each level's values apply in full (linear in between, flat outside). */
export const DELIVERY_HEAT_ANCHORS: Record<IntensityLevel, number> = { calm: 0.2, building: 0.42, heated: 0.67, frenzy: 0.88 };

/** Bid throttle per level (narrator `bidGapMs`). */
export const BID_GAP_MS: Record<IntensityLevel | 'hush', number> = { calm: 900, building: 850, heated: 750, frenzy: 600, hush: 900 };

/** Playback-rate cap (1.06 ≈ one semitone). */
export const MAX_PLAYBACK_RATE = 1.06;

/** Browser fallback voice: rate × (1 + this × heat), pitch + `BROWSER_PITCH_PER_HEAT` × heat. */
export const BROWSER_RATE_PER_HEAT = 0.08;
export const BROWSER_PITCH_PER_HEAT = 0.06;

export interface IntensityInput {
  heat: number;
  level: IntensityLevel;
  hush: boolean;
}

export interface Delivery extends DeliveryPoint {
  bidGapMs: number;
  heat: number;
  level: IntensityLevel;
  hush: boolean;
}

/** Today's delivery (intensity off). */
export const NEUTRAL_DELIVERY: Delivery = { ...DELIVERY.calm, bidGapMs: BID_GAP_MS.calm, heat: 0, level: 'calm', hush: false };

const ORDER: IntensityLevel[] = ['calm', 'building', 'heated', 'frenzy'];
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export function deliveryFor(s: IntensityInput | null | undefined, o: { pitchLift?: boolean } = {}): Delivery {
  if (!s) return NEUTRAL_DELIVERY;
  const heat = Math.min(1, Math.max(0, Number.isFinite(s.heat) ? s.heat : 0));
  let point: DeliveryPoint;
  if (s.hush) point = DELIVERY.hush;
  else {
    let i = 0;
    while (i < ORDER.length - 1 && heat > DELIVERY_HEAT_ANCHORS[ORDER[i + 1]]) i++;
    const lo = ORDER[i];
    const hi = ORDER[Math.min(ORDER.length - 1, i + 1)];
    const a = DELIVERY_HEAT_ANCHORS[lo];
    const b = DELIVERY_HEAT_ANCHORS[hi];
    const t = hi === lo || heat <= a ? 0 : Math.min(1, (heat - a) / (b - a));
    const A = DELIVERY[lo];
    const B = DELIVERY[hi];
    point = {
      rate: lerp(A.rate, B.rate, t),
      partGapMs: lerp(A.partGapMs, B.partGapMs, t),
      presenceDb: lerp(A.presenceDb, B.presenceDb, t),
      wet: lerp(A.wet, B.wet, t),
      duck: lerp(A.duck, B.duck, t),
    };
  }
  const rate = o.pitchLift === false ? 1 : Math.min(MAX_PLAYBACK_RATE, point.rate);
  return {
    ...point,
    rate: Math.round(rate * 1000) / 1000,
    partGapMs: Math.round(point.partGapMs),
    bidGapMs: BID_GAP_MS[s.hush ? 'hush' : s.level],
    heat,
    level: s.level,
    hush: s.hush,
  };
}

/** Browser fallback voice tuning for a delivery (no change at heat 0). */
export function browserVoiceFor(d: Delivery, rate: number, pitch: number, o: { pitchLift?: boolean } = {}): { rate: number; pitch: number } {
  return {
    rate: rate * (1 + BROWSER_RATE_PER_HEAT * d.heat),
    pitch: o.pitchLift === false ? pitch : pitch + BROWSER_PITCH_PER_HEAT * d.heat,
  };
}
