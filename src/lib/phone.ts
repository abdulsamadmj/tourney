/**
 * Player phone numbers (migrations/0011_player_phone.sql). Shared by the browser (the player
 * dialog, the CSV preview, the offline demo store) and the Worker (create / update / import), so
 * both accept and store the same thing.
 *
 * Stored form: E.164-like, a `+` and 8 to 15 digits, no spaces (`+919876543210`). Input may carry
 * spaces, dashes, dots and brackets. A number written without a country code (10 digits, or 11
 * with the trunk `0`) gets DEFAULT_COUNTRY_CODE; `00` is read as the international `+`; any other
 * run of digits is taken to start with its own country code.
 *
 * Who may read a stored number is decided by the Worker (worker/context.ts phoneScope): the
 * tournament's owner, co-admins and platform admins, and the captain of the player's team.
 */

/** Country code for numbers written without one: India, the app's audience. Digits only. */
export const DEFAULT_COUNTRY_CODE = '91';

export const PHONE_MIN_DIGITS = 8;
export const PHONE_MAX_DIGITS = 15;

export type PhoneResult = { ok: true; value: string | null } | { ok: false; error: string };

const PHONE_ERROR = `must be a phone number of ${PHONE_MIN_DIGITS} to ${PHONE_MAX_DIGITS} digits, like +91 98765 43210`;

/**
 * Normalise a phone number for storage. Empty input (undefined, null, '' or blanks) is "no
 * number" (`value: null`), since the field is optional.
 */
export function normalizePhone(raw: unknown): PhoneResult {
  if (raw === undefined || raw === null) return { ok: true, value: null };
  if (typeof raw !== 'string') return { ok: false, error: 'must be a string' };
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: null };
  if (trimmed.length > 40 || !/^\+?[\d\s\-().]+$/.test(trimmed)) return { ok: false, error: PHONE_ERROR };
  const plus = trimmed.startsWith('+');
  let digits = trimmed.replace(/\D/g, '');
  if (!plus) {
    if (digits.startsWith('00')) digits = digits.slice(2);
    else if (digits.length === 10) digits = DEFAULT_COUNTRY_CODE + digits;
    else if (digits.length === 11 && digits.startsWith('0')) digits = DEFAULT_COUNTRY_CODE + digits.slice(1);
  }
  if (digits.length < PHONE_MIN_DIGITS || digits.length > PHONE_MAX_DIGITS || digits.startsWith('0')) {
    return { ok: false, error: PHONE_ERROR };
  }
  return { ok: true, value: `+${digits}` };
}

/**
 * WhatsApp chat link for a stored number (`+919876543210` -> `https://wa.me/919876543210`), or
 * null. With `text`, the chat opens with that message typed in (`?text=`, URL-encoded).
 */
export function whatsappUrl(phone: string | null | undefined, text?: string): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, '');
  if (digits.length < PHONE_MIN_DIGITS || digits.length > PHONE_MAX_DIGITS) return null;
  return text ? `https://wa.me/${digits}?text=${encodeURIComponent(text)}` : `https://wa.me/${digits}`;
}

/** Readable form of a stored number: `+91 98765 43210` for India, else `+<digits>` as stored. */
export function formatPhone(phone: string | null | undefined): string {
  if (!phone) return '';
  const m = /^\+91(\d{5})(\d{5})$/.exec(phone);
  return m ? `+91 ${m[1]} ${m[2]}` : phone;
}
