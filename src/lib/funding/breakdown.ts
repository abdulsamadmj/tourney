/**
 * What a fund's goal is made of (funding_settings.breakdown, migrations/0013_funding_breakdown.sql):
 * line items, some covered by a sponsor. Pure; shared by the Worker (validation, totals, the link
 * preview) and the SPA (fund page, admin editor).
 */

export interface FundItem {
  label: string;
  amount_rupees: number;
  /** Sponsor that already covers this item (counts as raised), or null. */
  covered_by: string | null;
}

export const FUND_ITEMS_MAX = 20;
export const FUND_LABEL_MAX = 60;
export const FUND_ITEM_MAX_RUPEES = 10_000_000;

const clean = (s: unknown, max: number) =>
  typeof s === 'string'
    ? s
        .replace(/[\u0000-\u001f\u007f]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, max)
    : '';

/** Validated items from a request body, or `{ error }`. Empty labels / zero amounts are refused. */
export function parseBreakdown(raw: unknown): FundItem[] | { error: string } {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) return { error: 'breakdown must be a list' };
  if (raw.length > FUND_ITEMS_MAX) return { error: `breakdown has at most ${FUND_ITEMS_MAX} items` };
  const items: FundItem[] = [];
  for (const [i, r] of raw.entries()) {
    if (!r || typeof r !== 'object') return { error: `breakdown item ${i + 1} is not an object` };
    const o = r as Record<string, unknown>;
    const label = clean(o.label, FUND_LABEL_MAX);
    const amount = o.amount_rupees;
    if (!label) return { error: `breakdown item ${i + 1} needs a label` };
    if (typeof amount !== 'number' || !Number.isInteger(amount) || amount <= 0 || amount > FUND_ITEM_MAX_RUPEES) {
      return { error: `${label}: the amount must be a whole number of rupees above 0` };
    }
    const sponsor = clean(o.covered_by, FUND_LABEL_MAX);
    items.push({ label, amount_rupees: amount, covered_by: sponsor || null });
  }
  return items;
}

/** Items stored as JSON (malformed: none). */
export function breakdownOf(json: string | null | undefined): FundItem[] {
  if (!json) return [];
  try {
    const v = parseBreakdown(JSON.parse(json));
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

export const breakdownGoal = (items: FundItem[]) => items.reduce((n, i) => n + i.amount_rupees, 0);
export const sponsoredRupees = (items: FundItem[]) => items.reduce((n, i) => n + (i.covered_by ? i.amount_rupees : 0), 0);
