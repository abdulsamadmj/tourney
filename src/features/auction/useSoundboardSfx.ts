import { useEffect } from 'react';
import { claimOnce, sample, sfxEngine } from '@/lib/sfx';
import { subscribeSoundboardSfx } from '@/lib/cloudflare/soundboard';
import type { SfxMessage } from '@/lib/soundboard/types';

/**
 * Play the soundboard presses on a screen that shows the stage (the big screen). Frames come from
 * the AuctionRoom socket (Cloudflare) or the other tabs (demo), already checked for age.
 *
 * Playback goes through the shared SFX engine: it is unlocked by the screen's first gesture, obeys
 * the screen's sound toggle and volume, and is ducked (not cut) while the narrator speaks; the
 * narrator itself is never stopped.
 */
export function playSfxMessage(msg: SfxMessage): boolean {
  // One play per press, even if two hooks or a replayed frame see it.
  if (!claimOnce(`soundboard:${msg.padId}:${msg.at}`, 10_000)) return false;
  sample(msg.url, { gain: Math.min(1, Math.max(0, msg.volume)) });
  return true;
}

export function useSoundboardSfx(tournamentId: string | null | undefined): void {
  useEffect(() => {
    if (!tournamentId) return;
    sfxEngine().install();
    return subscribeSoundboardSfx(tournamentId, msg => void playSfxMessage(msg));
  }, [tournamentId]);
}
