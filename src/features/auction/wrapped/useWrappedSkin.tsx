import { useTheme } from '@/theme/ThemeProvider';
import type { WrappedSkin } from './contract';
import { sharedWrappedSkin } from './SharedSkin';

/**
 * The active theme's Auction Wrapped skin (AuctionExperience.wrapped), falling back to the shared
 * skin. Used by the Wrapped page, its PNG export and the dev preview (`/dev/wrapped`).
 */
export function useWrappedSkin(): WrappedSkin {
  const { experience } = useTheme();
  return experience.wrapped ?? sharedWrappedSkin;
}
