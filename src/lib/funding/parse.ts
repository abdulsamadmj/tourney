/**
 * Funding: reading payment claims out of free-form WhatsApp messages and the organiser's Telegram
 * replies, and the public display rules (worker/routes/funding.ts, src/features/funding).
 * Pure functions, shared by the Worker and the SPA.
 */

/** UPI transaction reference (UTR / "UPI transaction ID"): exactly 12 digits. */
export const UTR_RE = /^\d{12}$/;

/**
 * The UTR in a message: a run of exactly 12 digits (not part of a longer number such as an account
 * number). With several, the one right after "UTR" / "UPI ..." wins, then one after "ref" /
 * "txn" / "transaction", else the first.
 */
export function parseUtr(text: string): string | null {
  const runs = [...text.matchAll(/(?<!\d)\d{12}(?!\d)/g)];
  if (!runs.length) return null;
  const after = (label: RegExp) => runs.find(m => label.test(text.slice(Math.max(0, m.index - 30), m.index)));
  const best = after(/(utr|upi)[^\d\n]{0,20}$/i) ?? after(/(ref(erence)?|txn|transaction)[^\d\n]{0,20}$/i) ?? runs[0];
  return best[0];
}

const MAX_PAISE = 10_000_000 * 100;

/** Rupees as written ("1,500", "250.50") to paise, or null when it is not a sensible amount. */
function toPaise(raw: string): number | null {
  const n = Number(raw.replace(/,/g, ''));
  if (!Number.isFinite(n) || n <= 0) return null;
  const paise = Math.round(n * 100);
  return paise > 0 && paise <= MAX_PAISE ? paise : null;
}

/**
 * The amount in a donor's message, in paise: "₹500", "Rs. 1,500", "INR 250.50", "500 rs",
 * "amount: 500", or a message that is only a number ("500"). Bare numbers inside longer text are
 * ignored (they are usually UTRs, phone numbers or dates).
 */
export function parseAmount(text: string): number | null {
  const tagged =
    /(?:₹|\brs\.?|\binr)\s*([\d,]+(?:\.\d{1,2})?)/i.exec(text) ??
    /([\d,]+(?:\.\d{1,2})?)\s*(?:₹|rs\b|rupees?\b|inr\b|\/-)/i.exec(text) ??
    /\bamount\s*[:=-]?\s*([\d,]+(?:\.\d{1,2})?)/i.exec(text) ??
    /^\s*([\d,]{1,9}(?:\.\d{1,2})?)\s*$/.exec(text);
  if (!tagged) return null;
  const digits = tagged[1].replace(/,/g, '');
  if (UTR_RE.test(digits.split('.')[0])) return null;
  return toPaise(tagged[1]);
}

export const ANONYMOUS = 'Anonymous';

/**
 * A name the donor asked for: "name: Rahul K" (one line), or "anonymous" / "anon" anywhere.
 * Null when they said nothing about it.
 */
export function parseName(text: string): string | null {
  const named = /^\s*name\s*[:=-]\s*(.+?)\s*$/im.exec(text);
  if (named) return cleanName(named[1]);
  if (/\banon(ymous)?\b/i.test(text)) return ANONYMOUS;
  return null;
}

/** Trim, collapse spaces, drop control characters, cap at 40 characters. Empty: Anonymous. */
export function cleanName(raw: string): string {
  const s = raw.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40);
  return s || ANONYMOUS;
}

/**
 * Default public name from a WhatsApp profile name: the first word plus the last word's initial
 * ("Rahul Krishnan" -> "Rahul K."), so the full name is not published unless the donor sends one.
 */
export function publicName(profileName: string | null | undefined): string {
  const words = (profileName ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return ANONYMOUS;
  const first = words[0].slice(0, 30);
  if (words.length === 1) return first;
  const initial = [...words[words.length - 1]][0];
  return initial ? `${first} ${initial.toUpperCase()}.` : first;
}

/** What the organiser can change by replying to a Telegram notification. */
export interface OrganiserEdit {
  amountPaise?: number;
  utr?: string;
  name?: string;
}

/**
 * An organiser's reply: "500" or "₹500" sets the amount, "utr 123456789012" the UTR,
 * "name Rahul K" the public name. Several can go on separate lines. Null when nothing matched.
 */
export function parseOrganiserEdit(text: string): OrganiserEdit | null {
  const edit: OrganiserEdit = {};
  for (const line of text.split('\n')) {
    const l = line.trim();
    if (!l) continue;
    const utr = /^utr\s*[:=-]?\s*(\d{12})$/i.exec(l);
    const name = /^name\s*[:=-]?\s*(.+)$/i.exec(l);
    const amount = /^(?:₹|rs\.?|inr|amount)?\s*[:=-]?\s*([\d,]+(?:\.\d{1,2})?)\s*(?:rs|₹|\/-)?$/i.exec(l);
    if (utr) edit.utr = utr[1];
    else if (name) edit.name = cleanName(name[1]);
    else if (amount && !UTR_RE.test(amount[1].replace(/,/g, ''))) {
      const paise = toPaise(amount[1]);
      if (paise) edit.amountPaise = paise;
    }
  }
  return Object.keys(edit).length ? edit : null;
}

/** "••••1234" for the public page. */
export function maskUtr(utr: string | null | undefined): string | null {
  return utr ? `••••${utr.slice(-4)}` : null;
}

/** "₹1,500" / "₹250.50" (Indian digit grouping). */
export function formatRupees(paise: number): string {
  const rupees = paise / 100;
  return '₹' + rupees.toLocaleString('en-IN', { minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 });
}

/** upi://pay link for the QR code on the public page (NPCI deep link; amount left to the payer). */
export function upiPayLink(upiId: string, payeeName: string | null | undefined, note: string): string {
  const qs = new URLSearchParams({ pa: upiId, cu: 'INR', tn: note.slice(0, 50) });
  if (payeeName) qs.set('pn', payeeName);
  return `upi://pay?${qs.toString().replace(/\+/g, '%20')}`;
}
