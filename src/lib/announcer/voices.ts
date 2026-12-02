/**
 * Voice selection: the best bold male English voice the browser offers.
 *
 * Order:
 *  1. the voice saved in prefs (if it still exists),
 *  2. high-quality (Premium / Enhanced / Siri / Natural) voices from the male list below,
 *  3. the male list in order: Daniel (en-GB), Google UK English Male, Arthur, Aaron, Oliver,
 *     Gordon, Evan, Nathan, Tom, Alex, Microsoft Ryan / Guy / Thomas / George / David / Mark,
 *     Rishi, Reed, Eddy, … Fred (last resort),
 *  4. any other English voice whose name reads male (no novelty voices),
 *  5. any English voice (en-GB first, then en-US, then other en-*), novelty voices last,
 *  6. none: the browser default voice with lang en-GB.
 */

/** The subset of SpeechSynthesisVoice we use (so tests can pass plain objects). */
export interface VoiceLike {
  name: string;
  lang: string;
  voiceURI?: string;
  localService?: boolean;
  default?: boolean;
}

/** Male voices in order of preference (matched against the name without its "(English (UK))" suffix). */
export const MALE_VOICE_ORDER = [
  'daniel',
  'google uk english male',
  'arthur',
  'aaron',
  'oliver',
  'gordon',
  'evan',
  'nathan',
  'tom',
  'alex',
  'microsoft ryan',
  'microsoft guy',
  'microsoft thomas',
  'microsoft george',
  'microsoft william',
  'microsoft christopher',
  'microsoft eric',
  'microsoft david',
  'microsoft mark',
  'rishi',
  'lee',
  'reed',
  'eddy',
  'fred',
];

/** macOS novelty / effect voices: never chosen over a real voice. */
const NOVELTY = new Set([
  'albert', 'bad news', 'bahh', 'bells', 'boing', 'bubbles', 'cellos', 'good news', 'jester', 'organ', 'superstar',
  'trinoids', 'whisper', 'wobble', 'zarvox', 'junior', 'ralph', 'grandpa', 'grandma', 'rocko', 'kathy', 'princess',
  'deranged', 'hysterical', 'pipe organ',
]);

const MALE_HINT = /\b(male|man|guy|daniel|aaron|arthur|fred|alex|tom|oliver|evan|nathan|gordon|lee|rishi|reed|eddy|david|mark|george|ryan|james|thomas|william|christopher|eric|roger|brian|andrew|liam|ethan|davis|jason|tony|steffan|connor|mitchell|william|neil)\b/i;
const FEMALE_HINT = /\b(female|woman|samantha|karen|moira|tessa|kate|serena|fiona|victoria|allison|ava|susan|zira|hazel|libby|sonia|jenny|aria|emma|flo|sandy|shelley|veena|nicky|martha|catherine)\b/i;

/** "Daniel (English (UK))" → "daniel"; "Microsoft Ryan Online (Natural) - English (UK)" → "microsoft ryan online". */
export function baseName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\s*-\s*english.*$/, '')
    .replace(/\s*\(.*$/, '')
    .trim();
}

export const isEnglish = (v: VoiceLike) => /^en([-_]|$)/i.test(v.lang || '');

/** 2 = premium / natural, 1 = enhanced / siri, 0 = compact. */
export function voiceQuality(v: VoiceLike): number {
  const s = `${v.name} ${v.voiceURI ?? ''}`.toLowerCase();
  if (/premium|natural|neural/.test(s)) return 2;
  if (/enhanced|siri/.test(s)) return 1;
  return 0;
}

function maleIndex(v: VoiceLike): number {
  const b = baseName(v.name);
  for (let i = 0; i < MALE_VOICE_ORDER.length; i++) {
    const n = MALE_VOICE_ORDER[i];
    if (b === n || b.startsWith(`${n} `)) return i;
  }
  return -1;
}

const isNovelty = (v: VoiceLike) => NOVELTY.has(baseName(v.name));

function langRank(v: VoiceLike): number {
  const l = (v.lang || '').toLowerCase().replace('_', '-');
  if (l === 'en-gb') return 0;
  if (l === 'en-us') return 1;
  if (l === 'en-au' || l === 'en-ie' || l === 'en-nz') return 2;
  return 3;
}

/** Sort key, lower is better. Exported for tests. */
export function voiceScore(v: VoiceLike): number {
  if (!isEnglish(v)) return 1e6;
  const q = voiceQuality(v);
  const mi = maleIndex(v);
  if (mi >= 0) {
    // High-quality list voices first, then the list in order; within a name, better quality first.
    const fredPenalty = MALE_VOICE_ORDER[mi] === 'fred' ? 4000 : 0; // Fred: after any other male voice, before non-male ones
    return (q > 0 ? 0 : 1000) + mi * 10 - q + fredPenalty;
  }
  if (isNovelty(v)) return 9000 + langRank(v);
  const male = MALE_HINT.test(v.name) && !FEMALE_HINT.test(v.name);
  if (male) return 3000 + langRank(v) * 10 - q;
  return 6000 + langRank(v) * 10 - q;
}

/** English voices, best first. */
export function rankVoices<V extends VoiceLike>(voices: readonly V[]): V[] {
  return voices
    .filter(isEnglish)
    .map((v, i) => ({ v, i, s: voiceScore(v) }))
    .sort((a, b) => a.s - b.s || a.i - b.i)
    .map(x => x.v);
}

/** The voice to use: the saved one when available, else the best ranked; null when there is no English voice. */
export function pickVoice<V extends VoiceLike>(voices: readonly V[], preferred?: string | null): V | null {
  if (preferred) {
    const exact = voices.find(v => v.name === preferred);
    if (exact) return exact;
  }
  return rankVoices(voices)[0] ?? null;
}
