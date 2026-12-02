/** Context for a bid sound. */
export interface BidSfxCtx {
  /** New price. */
  amount: number;
  /** Raise over the previous price (null when unknown). */
  delta: number | null;
  /** Bids within the last 2000ms including this one (≥ 3 = burst). */
  burst: number;
  /** Opening bid on this player. */
  isFirst: boolean;
  /** True when this bid takes the lead from a different team than the previous leader. */
  leadChange?: boolean;
}

/**
 * A set of auction sounds. Each function synthesises its sound with the toolkit in `synth.ts`
 * (`tone`, `noise`, `fm`, `chord`, `mtof`, `semi`) and returns nothing. Called centrally by
 * `useAuctionSfx` (via AuctionOverlayHost) and the captain console; never call them in render.
 */
export interface SfxPack {
  /** A bid landed. Pitch should scale with `amount`. */
  bid(ctx: BidSfxCtx): void;
  /** Bid during a burst (n = burst size ≥ 3). Falls back to `bid` when absent. Throttled to ~1 per 110ms. */
  burst?(n: number): void;
  /** Captain console only: your team was outbid. */
  outbid?(): void;
  /** Hammer down. */
  sold(ctx: { price: number }): void;
  /** Player passed / unsold. */
  unsold(): void;
  /** A new player entered the ring. */
  nominate(): void;
  /** Bid clock, once per second in the last 5s (secondsLeft = 5..1). */
  tick(secondsLeft: number): void;
  /** Bid clock reached zero (optional). */
  timerEnd?(): void;
  /** Auction paused / resumed (optional). */
  pause?(): void;
  resume?(): void;
  /** Small UI confirmation (sound toggle on, console buttons). */
  uiTap?(): void;
}
