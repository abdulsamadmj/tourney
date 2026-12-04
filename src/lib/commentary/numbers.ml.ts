/**
 * Malayalam auction price words: every multiple of 5 from 5 to 2000, as the commentator calls them
 * ("അമ്പത്", "നൂറ്റമ്പത്", "ഇരുന്നൂറ്"). Pure, deterministic, no network.
 *
 * Morphology used (conservative, standard written forms; see `UNCERTAIN_ML_NUMBER_FORMS`):
 *  - 5..95 come from a fixed table (no rules).
 *  - Hundreds have a bare form (നൂറ്) and a combining form (നൂറ്റി) used before a following number.
 *    Joining the combining form to the rest follows Malayalam sandhi:
 *      · before അമ്പത് (50, 55) the linking -ി and the initial അ elide: നൂറ്റി + അമ്പത് → നൂറ്റമ്പത്
 *        (the everyday auction form, as in the owner's brief: 150 നൂറ്റമ്പത്);
 *      · before any other vowel a glide യ is inserted: നൂറ്റി + അഞ്ച് → നൂറ്റിയഞ്ച്,
 *        നൂറ്റി + ഇരുപത് → നൂറ്റിയിരുപത്, നൂറ്റി + എഴുപത് → നൂറ്റിയെഴുപത്;
 *      · before a stop consonant (പ, ത) the consonant doubles: നൂറ്റി + പത്ത് → നൂറ്റിപ്പത്ത്,
 *        നൂറ്റി + തൊണ്ണൂറ് → നൂറ്റിത്തൊണ്ണൂറ്;
 *      · before a nasal (മ, ന) it simply joins: നൂറ്റിമുപ്പത്, നൂറ്റിനാല്പത്.
 *  - Above 1000 the thousand is kept as a separate word for clarity in speech:
 *    1250 → "ആയിരത്തി ഇരുന്നൂറ്റമ്പത്", 2000 → "രണ്ടായിരം".
 */

/** 5..95 in steps of 5. Standard written forms (ഇരുപത്തിയഞ്ച്, not the colloquial ഇരുപത്തഞ്ച്). */
const BELOW_100: Record<number, string> = {
  5: 'അഞ്ച്',
  10: 'പത്ത്',
  15: 'പതിനഞ്ച്',
  20: 'ഇരുപത്',
  25: 'ഇരുപത്തിയഞ്ച്',
  30: 'മുപ്പത്',
  35: 'മുപ്പത്തിയഞ്ച്',
  40: 'നാല്പത്',
  45: 'നാല്പത്തിയഞ്ച്',
  50: 'അമ്പത്',
  55: 'അമ്പത്തിയഞ്ച്',
  60: 'അറുപത്',
  65: 'അറുപത്തിയഞ്ച്',
  70: 'എഴുപത്',
  75: 'എഴുപത്തിയഞ്ച്',
  80: 'എൺപത്',
  85: 'എൺപത്തിയഞ്ച്',
  90: 'തൊണ്ണൂറ്',
  95: 'തൊണ്ണൂറ്റിയഞ്ച്',
};

/** Hundreds: [bare, combining]. */
const HUNDREDS: Record<number, [string, string]> = {
  1: ['നൂറ്', 'നൂറ്റി'],
  2: ['ഇരുന്നൂറ്', 'ഇരുന്നൂറ്റി'],
  3: ['മുന്നൂറ്', 'മുന്നൂറ്റി'],
  4: ['നാനൂറ്', 'നാനൂറ്റി'],
  5: ['അഞ്ഞൂറ്', 'അഞ്ഞൂറ്റി'],
  6: ['അറുനൂറ്', 'അറുനൂറ്റി'],
  7: ['എഴുനൂറ്', 'എഴുനൂറ്റി'],
  8: ['എണ്ണൂറ്', 'എണ്ണൂറ്റി'],
  9: ['തൊള്ളായിരം', 'തൊള്ളായിരത്തി'],
};

const THOUSAND = 'ആയിരം';
const THOUSAND_COMBINING = 'ആയിരത്തി';
const TWO_THOUSAND = 'രണ്ടായിരം';

/** Independent vowel → the vowel sign it becomes after the glide യ (അ has none). */
const VOWEL_SIGN: Record<string, string> = {
  'അ': '',
  'ആ': 'ാ',
  'ഇ': 'ി',
  'ഈ': 'ീ',
  'ഉ': 'ു',
  'ഊ': 'ൂ',
  'എ': 'െ',
  'ഏ': 'േ',
  'ഒ': 'ൊ',
  'ഓ': 'ോ',
};
/** Stops that double after the combining -ി (ക ച ട ത പ). */
const STOPS = new Set(['ക', 'ച', 'ട', 'ത', 'പ']);
const VIRAMA = '്';
const SIGN_I = 'ി';

/** Join a combining form (ending in -ി) with the following number word, with sandhi. */
export function joinCombining(combining: string, rest: string): string {
  const first = rest[0];
  if (rest.startsWith('അമ്പത്')) return combining.slice(0, -SIGN_I.length) + rest.slice(1);
  if (first in VOWEL_SIGN) return combining + 'യ' + VOWEL_SIGN[first] + rest.slice(1);
  if (STOPS.has(first)) return combining + first + VIRAMA + rest;
  return combining + rest;
}

/** Malayalam word for 1..999 when it is a multiple of 5 (null otherwise). */
function under1000(n: number): string | null {
  if (n <= 0 || n >= 1000 || n % 5 !== 0) return null;
  if (n < 100) return BELOW_100[n] ?? null;
  const h = Math.floor(n / 100);
  const rest = n % 100;
  const [bare, combining] = HUNDREDS[h];
  if (rest === 0) return bare;
  return joinCombining(combining, BELOW_100[rest]);
}

/** Highest price with a word. */
export const ML_PRICE_MAX = 2000;

/**
 * The spoken Malayalam price for an auction amount: every multiple of 5 from 5 to 2000.
 * Returns null for anything else (the director then leaves the price out rather than guess).
 */
export function mlPriceWord(amount: number): string | null {
  if (!Number.isInteger(amount) || amount < 5 || amount > ML_PRICE_MAX || amount % 5 !== 0) return null;
  if (amount === 2000) return TWO_THOUSAND;
  if (amount === 1000) return THOUSAND;
  if (amount > 1000) {
    const rest = under1000(amount - 1000);
    return rest ? `${THOUSAND_COMBINING} ${rest}` : null;
  }
  return under1000(amount);
}

/** Every price word (5..2000), in order. */
export function allMlPriceWords(): Array<{ amount: number; word: string }> {
  const out: Array<{ amount: number; word: string }> = [];
  for (let n = 5; n <= ML_PRICE_MAX; n += 5) out.push({ amount: n, word: mlPriceWord(n)! });
  return out;
}

/**
 * Forms a native speaker should confirm before rendering (the table above uses the standard
 * written form; the alternative is what a commentator may actually say). Each entry names the
 * values it affects.
 */
export const UNCERTAIN_ML_NUMBER_FORMS: ReadonlyArray<{ values: string; used: string; alternative: string; note: string }> = [
  { values: '25, 35, … 95 (x5)', used: 'ഇരുപത്തിയഞ്ച്', alternative: 'ഇരുപത്തഞ്ച്', note: 'Standard written form with the glide; the shorter colloquial form is common in fast calls.' },
  { values: '200 and 2xx', used: 'ഇരുന്നൂറ്', alternative: 'ഇരുനൂറ്', note: 'Owner brief uses ഇരുന്നൂറ്; many dictionaries spell ഇരുനൂറ്. Pick one for the whole ladder.' },
  { values: '700 and 7xx', used: 'എഴുനൂറ്', alternative: 'എഴുന്നൂറ്', note: 'Both spellings are in use.' },
  { values: '40, 45, 140 …', used: 'നാല്പത്', alternative: 'നാൽപ്പത് / നാൽപത്', note: 'Old vs new orthography; pronunciation is the same.' },
  { values: '150, 250, … 950, 1050 …', used: 'നൂറ്റമ്പത് (elided)', alternative: 'നൂറ്റിയമ്പത്', note: 'Elision used only before അമ്പത് (as in the brief); other vowels keep the glide (നൂറ്റിയഞ്ച്).' },
  { values: '105, 205 … (x05)', used: 'നൂറ്റിയഞ്ച്', alternative: 'നൂറ്റഞ്ച്', note: 'Colloquial speech often elides here too.' },
  { values: '110, 115, 190 …', used: 'നൂറ്റിപ്പത്ത്, നൂറ്റിത്തൊണ്ണൂറ്', alternative: '—', note: 'Doubling of പ / ത after the combining -ി: please confirm.' },
  { values: '9xx', used: 'തൊള്ളായിരത്തിയിരുപത് (920), തൊള്ളായിരത്തമ്പത് (950)', alternative: 'തൊള്ളായിരത്തി ഇരുപത്', note: 'Long compounds; a spaced form may be easier for the voice model.' },
  { values: '1005 … 1995', used: 'ആയിരത്തി ഇരുന്നൂറ്റമ്പത് (1250)', alternative: 'ആയിരത്തിയിരുന്നൂറ്റമ്പത്', note: 'Thousand kept as a separate word for clarity; confirm the spoken form.' },
  { values: '1100 … 1195', used: 'ആയിരത്തി നൂറ്', alternative: 'ആയിരത്തൊരുനൂറ് / ആയിരത്തി ഒരുനൂറ്', note: 'One hundred after a thousand is often said with ഒരു.' },
  { values: '1000', used: 'ആയിരം', alternative: 'ഒരായിരം', note: 'Bare ആയിരം for the call; ഒരായിരം is emphatic.' },
];
