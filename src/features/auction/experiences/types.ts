import type React from 'react';
import type { SfxPack } from '@/lib/sfx/types';
import type { AnnouncerScript } from '@/lib/announcer/script';
import type { RoundsVisuals } from '../rounds/contract';
import type { TournamentVisuals } from '@/lib/tournament/format/contract';
import type { WrappedSkin } from '../wrapped/contract';
import type {
  AuctionEvent,
  BidEvent,
  LiveAuctionState,
  NominatedEvent,
  OverlayEvent,
  SoldEvent,
  UnsoldEvent,
} from '../live/types';

export type { AuctionEvent, BidEvent, LiveAuctionState, NominatedEvent, OverlayEvent, SoldEvent, UnsoldEvent };

export interface ExperienceMeta {
  /** Also the `data-theme` value and the folder name convention. */
  id: string;
  name: string;
  tagline: string;
  /** 3–5 hex colours shown in the ThemeSwitcher. */
  swatches: string[];
  /** Sort order in the switcher (lower first). */
  order: number;
  colorScheme: 'light' | 'dark';
  /** Default theme when nothing is persisted (else `deadline-day`, else lowest order). */
  isDefault?: boolean;
  /** Hidden from the switcher whenever at least one non-hidden experience exists (still reachable via ?theme=id). */
  hidden?: boolean;
  /** Stylesheet URLs (e.g. Google Fonts css2 links) injected as <link> while this theme is active. */
  fonts?: string[];
}

export interface StageProps {
  live: LiveAuctionState;
  /** Overlay currently on screen (from the overlay host), so the Stage can react (dim, freeze, etc.). */
  activeEvent: AuctionEvent | null;
  reducedMotion: boolean;
  /** `?kiosk=1` projector mode: hide any chrome/status strip you consider non-essential. */
  kiosk: boolean;
}

export interface OverlayProps<E> {
  event: E;
  live: LiveAuctionState;
  /** Call once when the overlay is finished (also called by the host on skip / safety timeout). */
  onDone: () => void;
  reducedMotion: boolean;
  /** true inside captain/admin consoles: render smaller, contained overlays. */
  compact?: boolean;
  /**
   * Burst size: number of bids within the last 2000ms including this one (BidFlash only).
   * ≥ 3 means burst mode (spec 0.3): skip the entry beat, plate + value only, ~600ms.
   */
  burst?: number;
}

export interface AuctionExperience {
  meta: ExperienceMeta;
  Stage: React.FC<StageProps>;
  BidFlash: React.FC<OverlayProps<BidEvent>>;
  SoldCeremony: React.FC<OverlayProps<SoldEvent>>;
  UnsoldStamp: React.FC<OverlayProps<UnsoldEvent>>;
  NominatedIntro?: React.FC<OverlayProps<NominatedEvent>>;
  /**
   * Optional custom sounds, merged over the default pack (`src/lib/sfx/defaultPack.ts`): define
   * only the cues you want to change. Played centrally by the overlay host; see README "Sound".
   */
  sfx?: Partial<SfxPack>;
  /**
   * Optional auctioneer-narrator flavour (text-to-speech, `src/lib/announcer/`): override any
   * script moment (each returns 1-4 line variants; "|" splits clip parts for the neural voice),
   * nudge the pace (`rate` ~0.9-1.1; `pitch` affects the browser fallback voice only) and time the
   * "Sold!" line to your ceremony's impact (`soldDelayMs`, default 450). Everything else uses the
   * shared default script; see README "Narrator".
   */
  announcer?: Partial<AnnouncerScript & { rate?: number; pitch?: number; soldDelayMs?: number }>;
  /**
   * Optional theme versions of the randomiser round and squad reveal visuals (pack opening, squad
   * reveal, the round board, the final squads board); the shared design is the fallback.
   * Contract: src/features/auction/rounds/contract.ts RoundsVisuals.
   */
  rounds?: RoundsVisuals;
  /**
   * Optional theme version of Auction Wrapped (the 1080x1920 story slides of a finished auction,
   * `/t/:slug/wrapped`); the shared skin (`src/features/auction/wrapped/SharedSkin.tsx`) is the
   * fallback. Contract: src/features/auction/wrapped/contract.ts WrappedSkin.
   */
  wrapped?: WrappedSkin;
  /**
   * Optional theme versions of the tournament dashboard screens after the auction (group / knockout
   * draw reveals, the draw board, groups board, bracket, champions); the shared design is the
   * fallback. Contract: src/lib/tournament/format/contract.ts TournamentVisuals.
   */
  tournament?: TournamentVisuals;
}
