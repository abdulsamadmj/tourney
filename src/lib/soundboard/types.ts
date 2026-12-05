/**
 * Soundboard (owner brief 2026-12-05: "create a new console for soundboard, configurable; sounds
 * from myinstants.com; a link on the auction admin console's top bar"). Shared contract between
 * the Worker (worker/routes/soundboard.ts) and the SPA (src/features/soundboard/**).
 *
 * Storage: tournament_settings.extra_settings.soundboard (merged by the settings PATCH, so other
 * settings saves never drop it). Sounds live in the platform R2 bucket under
 * soundboard/<tournamentId>/<sha1>.<ext> and are served by the Worker (public, immutable).
 */

export const SOUNDBOARD_MAX_PADS = 24;
export const SOUND_MAX_BYTES = 1_000_000;
export const PAD_LABEL_MAX = 40;
/** Keyboard shortcuts a pad may take on the soundboard console (one pad per key). */
export const PAD_HOTKEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', 'q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p', 'a', 's', 'd', 'f'] as const;
export type PadHotkey = (typeof PAD_HOTKEYS)[number];
/** Where a press is heard: the big screen(s), the device pressing it, or both. */
export type SoundTarget = 'stage' | 'console' | 'both';

export interface SoundPad {
  /** Stable id (client-made, [a-z0-9-]{1,40}). */
  id: string;
  label: string;
  emoji?: string | null;
  /** A stored sound: `/api/tournaments/<id>/soundboard/sounds/<sha1>.<mp3|ogg|wav>` (never a third-party URL). */
  url: string;
  /** Pad colour, `#rrggbb`. */
  color?: string | null;
  hotkey?: PadHotkey | null;
  /** 0..1, multiplied with the board volume. Default 1. */
  gain?: number;
  /** Where the sound came from (shown as credit), e.g. "myinstants: faaah". */
  source?: string | null;
}

export interface SoundboardConfig {
  pads: SoundPad[];
  /** 0..1. Default 0.8. */
  volume: number;
  target: SoundTarget;
}

export const DEFAULT_SOUNDBOARD: SoundboardConfig = { pads: [], volume: 0.8, target: 'stage' };

/** One search hit from myinstants (GET /api/soundboard/search). */
export interface SoundSearchHit {
  title: string;
  /** https://www.myinstants.com/media/sounds/<name>.mp3 (preview straight from myinstants; import before use). */
  url: string;
  /** myinstants slug, e.g. "faaah-63455". */
  slug: string;
}

export interface SoundSearchResult {
  results: SoundSearchHit[];
  page: number;
  hasMore: boolean;
}

/**
 * Realtime message the AuctionRoom sends on the `auction` topic when a pad is pressed (a separate
 * type, so screens do not refetch the snapshot): screens that show the stage play `url`.
 */
export interface SfxMessage {
  type: 'sfx';
  topic: 'auction';
  /** Absolute path or URL of the stored sound. */
  url: string;
  /** Final volume 0..1 (board volume x pad gain). */
  volume: number;
  padId: string;
  label: string;
  /** ISO time the press was accepted; screens drop messages older than 5 s (reconnect replays). */
  at: string;
}

/*
 * HTTP API (worker/routes/soundboard.ts):
 *   GET  /api/soundboard/search?q=<text>&page=<n>          signed-in organisers (owner / co-admin of
 *        any tournament, or platform admin): myinstants search, parsed server-side, edge-cached 1 day.
 *        -> SoundSearchResult. Empty q = myinstants' trending page.
 *   POST /api/tournaments/:id/soundboard/import  { url }    admin of :id. url must be
 *        https://www.myinstants.com/media/sounds/<file>.mp3 (no other host, no redirects off-host);
 *        <= SOUND_MAX_BYTES, audio sniffed -> { url: <stored path>, bytes }.
 *   POST /api/tournaments/:id/soundboard/sounds             admin; raw body (audio/mpeg | audio/ogg |
 *        audio/wav), <= SOUND_MAX_BYTES, sniffed -> { url, bytes }.
 *   GET  /api/tournaments/:id/soundboard/sounds/:file       same visibility as the auction; immutable.
 *   PATCH /api/tournaments/:id/settings { soundboard: SoundboardConfig }   admin; validated
 *        (pads <= 24, unique ids and hotkeys, urls must be this tournament's stored sounds,
 *        label <= 40, colours #rrggbb, volume/gain 0..1, target enum) -> stored in extra_settings.soundboard.
 *        The soundboard comes back in the settings (bundle, live snapshot) as extra_settings.soundboard.
 *   POST /api/tournaments/:id/soundboard/play { pad_id }    admin; the pad must exist in the stored
 *        config; rate limited (about 3 per second per tournament); unless target is 'console', the
 *        AuctionRoom broadcasts an SfxMessage on 'auction' -> { ok: true, broadcast: boolean, sent: n }.
 */
