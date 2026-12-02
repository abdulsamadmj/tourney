/**
 * Numbers as spoken words, British auctioneer style ("a hundred and twenty",
 * "one thousand, two hundred and fifty"). Spelling numbers out keeps every voice consistent
 * (some read "120" as "one two zero" or "one-twenty").
 */

const ONES = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen',
];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];

function under100(n: number): string {
  if (n < 20) return ONES[n];
  const t = Math.floor(n / 10);
  const o = n % 10;
  return o ? `${TENS[t]}-${ONES[o]}` : TENS[t];
}

function under1000(n: number, casual: boolean): string {
  const h = Math.floor(n / 100);
  const r = n % 100;
  if (!h) return under100(r);
  const head = casual && h === 1 ? 'a hundred' : `${ONES[h]} hundred`;
  return r ? `${head} and ${under100(r)}` : head;
}

export interface NumberWordsOptions {
  /** "a hundred and twenty" instead of "one hundred and twenty" (bid calls). Default false. */
  casual?: boolean;
}

/** 150 → "one hundred and fifty"; 1250 → "one thousand, two hundred and fifty". Integers below a million. */
export function numberWords(value: number, { casual = false }: NumberWordsOptions = {}): string {
  if (!Number.isFinite(value)) return String(value);
  let n = Math.round(value);
  if (n < 0) return `minus ${numberWords(-n)}`;
  if (n >= 1_000_000) return String(n);
  if (n < 1000) return under1000(n, casual);
  const th = Math.floor(n / 1000);
  n %= 1000;
  const head = casual && th === 1 ? 'a thousand' : `${under1000(th, false)} thousand`;
  if (!n) return head;
  return n < 100 ? `${head} and ${under100(n)}` : `${head}, ${under1000(n, false)}`;
}
