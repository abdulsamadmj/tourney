/**
 * Live settings for the tournament context. TournamentProvider loads the settings once; screens
 * that already follow the tournament live (useLiveAuction: big screen, captain bidding, admin
 * console) hand each fresh copy back through this context, so a settings change made elsewhere
 * (e.g. the admin picking another stage theme) reaches every consumer without a reload.
 *
 * Kept apart from TournamentContext.tsx so the auction hooks do not pull in the router and auth.
 */
import { createContext, useContext } from 'react';
import type { TournamentSettings } from '@/types/database.types';

export type SyncSettings = (settings: TournamentSettings) => void;

export const SettingsSyncContext = createContext<SyncSettings | null>(null);

/** The tournament's settings setter, or null outside TournamentProvider. */
export function useSettingsSync(): SyncSettings | null {
  return useContext(SettingsSyncContext);
}

/** Same settings (so an unchanged copy does not re-render the whole tournament). */
export function sameSettings(a: TournamentSettings, b: TournamentSettings): boolean {
  if (a === b) return true;
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}
