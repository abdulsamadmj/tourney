/**
 * Times as people read them here: the 12-hour clock ("6:00 PM", "9:45 AM"). Every displayed time
 * goes through this (kick-offs, schedules, exports, the big screen, the WhatsApp posts); stored and
 * typed times (inputs, the format's "HH:mm") stay 24-hour.
 */
export function clock12(hours: number, minutes: number): string {
  const h = ((hours % 24) + 24) % 24;
  return `${h % 12 === 0 ? 12 : h % 12}:${String(minutes).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

/** A Date in the viewer's clock, 12-hour. */
export const time12 = (d: Date): string => clock12(d.getHours(), d.getMinutes());

/** "HH:mm" (the format's match-day times) as a 12-hour label. */
export function hhmm12(hhmm: string): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  return m ? clock12(Number(m[1]), Number(m[2])) : hhmm;
}
