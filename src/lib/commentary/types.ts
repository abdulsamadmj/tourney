/**
 * Contract between the commentary brain (StoryEngine + CommentaryDirector + phrasebook) and the
 * voice (pre-rendered clip library). docs/design/MALAYALAM_COMMENTARY.md.
 *
 * The brain only ever produces text from the approved phrasebook, already expanded (slots filled);
 * the library plays the clip rendered for exactly that text and reference. A line whose clips are
 * not all in the manifest is skipped (never spoken late, never in another voice).
 */
/** Same values as IntensityLevel (src/features/auction/live/intensity.ts), declared here so the Worker and scripts can import this file. */
export type IntensityLevel = 'calm' | 'building' | 'heated' | 'frenzy';

/** Commentary language. 'en' = the existing English auctioneer. */
export type CommentaryLang = 'en' | 'ml';

/** Which reference recording a line is rendered from: the energy comes from his own delivery. */
export type VoiceRef = 'calm' | 'rising' | 'peak';

/** Same priorities as the narrator's line kinds (narrator.ts LineKind). */
export type CommentaryKind = 'nominate' | 'bid' | 'sold' | 'unsold' | 'timer' | 'color' | 'status';

export interface CommentaryLine {
  kind: CommentaryKind;
  /** Clip parts in order, each an exact phrasebook text (slots filled), each one clip. */
  parts: { text: string; ref: VoiceRef }[];
  level: IntensityLevel | 'hush';
  /** Phrasebook entry ids used (logs, review sheet, tests). */
  sources: string[];
  /** StoryEngine talking point this line spends, if any (budget / cooldown bookkeeping). */
  storyline?: string;
}

/** One rendered clip in the manifest. */
export interface ClipEntry {
  /** clipKey(ref, text) */
  key: string;
  text: string;
  ref: VoiceRef;
  /** Path under the tournament's narration prefix, e.g. "ml/3f2a...c1.opus". */
  file: string;
  ms: number;
}

/**
 * Spoken (Malayalam script) forms of the roster's names, as the clips were rendered: the runtime
 * builds its roster from the same spellings, so every name part it asks for is in the manifest.
 * Teams and players are keyed by id (or by the written name), organisations by the text as written
 * in the player notes (before " · "). A team's form is without the "Team" prefix.
 */
export interface SpokenNames {
  teams?: Record<string, string>;
  players?: Record<string, string>;
  orgs?: Record<string, string>;
}

/** narration/<tournamentId>/manifest.json */
export interface ClipManifest {
  version: 1;
  lang: CommentaryLang;
  /** Voice id (e.g. "shaiju-indicf5-v1"): part of every key, so a new voice never reuses old clips. */
  voice: string;
  /** Owner switch: the big screen uses Malayalam commentary only when true. */
  enabled: boolean;
  /** Credit shown on the stage while it speaks. */
  credit: string;
  generatedAt: string;
  clips: ClipEntry[];
  /** Name spellings the clips were rendered from (scripts/narration/sync.ts --spoken). */
  spoken?: SpokenNames;
}

/** Text normalisation shared by the renderer and the player: same text, same key. */
export function normaliseText(text: string): string {
  return text.normalize('NFC').replace(/\s+/g, ' ').trim();
}

/** Stable clip key: SHA-1 hex of `voice|ref|text` (Web Crypto in the browser, node:crypto in scripts). */
export async function clipKey(voice: string, ref: VoiceRef, text: string): Promise<string> {
  const data = new TextEncoder().encode(`${voice}|${ref}|${normaliseText(text)}`);
  const digest = await crypto.subtle.digest('SHA-1', data);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}
