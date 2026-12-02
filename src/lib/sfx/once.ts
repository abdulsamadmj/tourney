/**
 * Process-wide "fire once" guard for feedback (sound, haptics). Keys are content-derived
 * (e.g. `bid:<bid id>`), so StrictMode double effects, remounts and two hosts on one page
 * can't play the same cue twice. Entries expire after `ttlMs`.
 */
const seen = new Map<string, number>();

export function claimOnce(key: string, ttlMs = 8000, now = Date.now()): boolean {
  if (seen.size > 400) {
    for (const [k, exp] of seen) if (exp <= now) seen.delete(k);
  }
  const exp = seen.get(key);
  if (exp != null && exp > now) return false;
  seen.set(key, now + ttlMs);
  return true;
}

/** Test helper. */
export function resetOnce() {
  seen.clear();
}
