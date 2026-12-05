export * from './types';
export { useLiveAuction, deriveLiveState, withClockWindow, currentLotBids, type UseLiveAuctionOptions, type DerivedLiveState } from './useLiveAuction';
export {
  StageClockContext,
  useStageClock,
  stageSecondsLeft,
  WALL_CLOCK,
  type StageClock,
  stageNow,
  stagePerfNow,
  stageTimeout,
  stageClearTimeout,
  isStageFrozen,
  setStagePaused,
  settleStage,
  subscribeStageTime,
  resetStageTime,
  useStageFrozen,
} from './stageClock';
export { useOverlayQueue, OVERLAY_RULES, type OverlayQueue, type ActiveOverlay } from './useEventQueue';
export { AuctionOverlayHost, type AuctionOverlayHostProps } from './AuctionOverlayHost';
export { useCountdown } from './useCountdown';
export { usePrefersReducedMotion } from './useReducedMotion';
export { useKiosk } from './useKiosk';
export * from './teamIdentity';
export { useStageSize, stageSizeOf, stageLayoutOf, roundsVariantOf, atLeast, STAGE_WIDTH_BREAKS, STAGE_HEIGHT_BREAKS, SHORT_HEIGHT, type StageSize, type StageSizeClass, type StageLayout } from './useStageSize';
export { useAuctionSfx, useLastSeconds, eventCueKey } from './useAuctionSfx';
export { lastLotOf, lotNumberOf, type LastLot } from './lastLot';
export { bidRules, maxAffordableBid, type BidRules } from './bidRules';
export * from './intensity';
export { useAuctionIntensity, useAuctionIntensityState, AuctionIntensityStore, type AuctionIntensitySnapshot } from './useAuctionIntensity';
export {
  badgeUrl,
  badgeRecord,
  badgeTone,
  markBadgeFailed,
  markBadgeLoaded,
  preloadBadge,
  preloadBadges,
  resolveBadge,
  useBadgePreload,
  useResolvedBadge,
  type BadgeTone,
  type BadgeRecord,
  type ResolvedBadge,
} from './teamBadge';
