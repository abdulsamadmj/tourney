import type { BidRules } from '../live/bidRules';

export { bidRules, maxAffordableBid, type BidRules } from '../live/bidRules';

/** Token amount with thin grouping, e.g. 1 250. */
export const tkn = (n: number | null | undefined) => (n ?? 0).toLocaleString('en-GB').replace(/,/g, ' ');

/** HH:MM:SS for log lines. */
export function clock(ms: number | string): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/** Name scale step by length (spec 0.4): 100% / 82% / 68%, never truncate. */
export function nameScale(name: string | null | undefined): number {
  const n = (name ?? '').length;
  if (n > 20) return 0.68;
  if (n > 14) return 0.82;
  return 1;
}

/** True when focus is in a text field (keyboard shortcuts must not fire). */
export function isTypingTarget(el: EventTarget | null): boolean {
  const t = el as HTMLElement | null;
  if (!t) return false;
  return t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable;
}

/** Smallest valid next bid (same rule the captain page has always used). */
export function minNextBid(currentBid: number, hasLeader: boolean, rules: BidRules): number {
  return hasLeader ? currentBid + rules.increment : Math.max(currentBid, rules.minStart);
}
