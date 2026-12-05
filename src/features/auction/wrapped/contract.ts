/**
 * Auction Wrapped (owner brief 2026-12-05: "auction wrapped: most bid, most competitive, most
 * spended club, etc., for each design track, Instagram story shareable resolution"). Shared
 * contract between the stats engine (src/lib/auction/wrapped.ts, pure, used by the Worker and the
 * demo store), the Wrapped page (src/features/auction/wrapped/**) and the per-theme skins
 * (src/features/auction/experiences/<theme>/wrapped/**).
 *
 * Every slide renders at exactly STORY_W x STORY_H CSS pixels (Instagram story, 9:16) and is
 * scaled down to fit the screen with a CSS transform; the PNG export renders the same node at
 * 1:1, so what you see is what you share. No stats are invented: a slide whose stat is null is
 * skipped. No player ratings anywhere (stage rule).
 */
import type React from 'react';

export const STORY_W = 1080;
export const STORY_H = 1920;
/** Keep text and faces inside this inset: Instagram overlays the top ~250 px and bottom ~280 px. */
export const SAFE_TOP = 250;
export const SAFE_BOTTOM = 280;
export const SAFE_X = 72;

export interface WrappedTeam {
  id: string;
  name: string;
  /** Uploaded badge, if any (fall back to the app's TeamCrest monogram). */
  logoUrl: string | null;
  /** Team colours if set ('#rrggbb'), else null (skins derive from the theme). */
  primary: string | null;
  secondary: string | null;
}

export interface WrappedPlayer {
  id: string;
  name: string;
  photoUrl: string | null;
  position: string | null;
}

export interface WrappedStats {
  tournament: { id: string; name: string; slug: string; logoUrl: string | null; date: string | null };
  totals: {
    playersSold: number;
    /** Players given out free by the randomiser (not counted as sales). */
    randomised: number;
    unsold: number;
    bids: number;
    /** Sum of final prices of real sales. */
    spent: number;
    /** First bid to last sale, minutes (null if no bids). */
    durationMin: number | null;
    averagePrice: number | null;
  };
  /** Most expensive sale. */
  topSigning: { player: WrappedPlayer; team: WrappedTeam; price: number; bids: number } | null;
  /** The lot with the most bids. */
  mostCompetitive: { player: WrappedPlayer; team: WrappedTeam | null; bids: number; clubs: number; startPrice: number | null; price: number | null } | null;
  /**
   * Club that spent the most. `purse`: its token allocation (null if unknown). `share`: its spend as
   * a fraction 0..1 of everything spent (0.16 = 16%), rounded to 2 decimals; null when nothing was spent.
   */
  biggestSpender: { team: WrappedTeam; spent: number; signings: number; purse: number | null; share: number | null } | null;
  /** Club that placed the most bids. */
  mostActive: { team: WrappedTeam; bids: number; lotsBidOn: number } | null;
  /** Two clubs that bid against each other on the most lots. */
  rivalry: { a: WrappedTeam; b: WrappedTeam; lots: number; bidsBetween: number } | null;
  /** Cheapest real sale (ties: the earliest). */
  bargain: { player: WrappedPlayer; team: WrappedTeam; price: number } | null;
  /** Biggest single raise over the previous bid. */
  biggestJump: { player: WrappedPlayer; team: WrappedTeam; from: number; to: number } | null;
  /** Longest lot (first bid to last bid) and the quickest sale. */
  longestLot: { player: WrappedPlayer; team: WrappedTeam | null; seconds: number } | null;
  quickestSale: { player: WrappedPlayer; team: WrappedTeam; seconds: number; price: number } | null;
  /**
   * Optional (added with the API): true when the auction has finished (status `completed` or
   * phase `done`). The page labels an unfinished auction's story "so far". Absent = unknown.
   */
  finished?: boolean;
  /** Every club's haul, most spent first. */
  squads: { team: WrappedTeam; signings: number; spent: number; topBuy: { player: WrappedPlayer; price: number } | null }[];
}

export type WrappedSlideKind =
  | 'intro'
  | 'topSigning'
  | 'mostCompetitive'
  | 'biggestSpender'
  | 'mostActive'
  | 'rivalry'
  | 'bargain'
  | 'biggestJump'
  | 'longestLot'
  | 'squads'
  | 'outro'
  /**
   * The stat sheet: every stat at once on one slide (totals, the nine headline stats, a compact
   * squads table). Always the last slide; also the page's `?slide=summary` view. Build it from
   * `summaryTotals` / `summaryCells` / `summarySquads` in slides.ts so every skin shows the same,
   * null-safe numbers.
   */
  | 'summary';

/** Slide order (a slide is skipped when its stat is null). */
export const WRAPPED_SLIDES: readonly WrappedSlideKind[] = [
  'intro', 'topSigning', 'mostCompetitive', 'biggestSpender', 'mostActive', 'rivalry', 'bargain', 'biggestJump', 'longestLot', 'squads', 'outro', 'summary',
];

export interface WrappedSlideProps {
  kind: WrappedSlideKind;
  stats: WrappedStats;
  /** 0-based index and count of the slides shown, for "3 / 9" marks. */
  index: number;
  count: number;
  /** True while being exported to PNG: no animation, everything in its final state. */
  still: boolean;
  /** Public URL of the Wrapped page (for the outro's "see yours at" line / QR). */
  shareUrl: string;
}

/**
 * A theme's Wrapped look. The page draws each slide inside a STORY_W x STORY_H box; `Slide`
 * renders one slide of any kind. Themes without their own skin use the shared one.
 */
export interface WrappedSkin {
  Slide: React.FC<WrappedSlideProps>;
}

/** Token, used as a tiny format helper by every skin: 1250 -> "1,250 TKN". */
export const fmtTkn = (n: number) => `${Math.round(n).toLocaleString('en-IN')} TKN`;
