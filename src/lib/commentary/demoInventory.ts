/**
 * The demo inventory (`scripts/narration/sync.ts --demo`): a small set of clips that makes a short
 * offline demo auction sound like the real commentary, because rendering costs minutes per clip on
 * a laptop. A subset of the full inventory (inventory.ts), never new text, so every demo clip is
 * also a production clip for the same voice and spellings.
 *
 *  - Prices: the standalone price parts over the ladder, capped where the demo autopilot really
 *    goes (openings 50-70, raises of 1-3 increments, 3-8 bids: finals mostly 100-250).
 *  - Names: "{player}!" for the auction pool, "ടീം {team}!" / "ടീം {team}..." for every team, the
 *    "ടീം {team} സ്വന്തമാക്കി" sentences per team (the calm sale) and the name sentences per
 *    pool player (the calm nomination).
 *  - Lines: the first `DEMO_VARIANTS` (6) variants of every group (moment x level) of the moments
 *    every demo lot reaches (nomination, bids, countdown, sale, unsold, status, lull, first sale,
 *    between lots), read from the phrasebook, so new variants and levels are picked up. Enough
 *    variety for the director's variant memory (no line again within 5 lots). No storylines, no
 *    rare callouts, no organisations.
 *
 * The player speaks only rendered parts in the demo (CommentaryRuntime `onlyRendered`), so a moment
 * left out here is just silent, or the line is said without that part.
 */
import { buildInventory, type InventoryItem } from './inventory';
import type { Moment, Phrasebook, Template } from './phrasebook';
import type { CommentaryRoster } from './roster';

/** Variants kept per group (template id without its `.n`): the first ones, in phrasebook order. */
export const DEMO_VARIANTS = 6;

/** Moments the demo renders: every group (level, tags) of these, up to DEMO_VARIANTS variants each. */
export const DEMO_MOMENTS: readonly Moment[] = [
  // Nomination: intro, name sentence, position, opening-price phrase.
  'nominate.intro',
  'nominate.name',
  'nominate.position',
  'nominate.base',
  // Bids.
  'bid.first',
  'bid.raise',
  'bid.war',
  'bid.jump',
  // Countdown.
  'countdown.once',
  'countdown.twice',
  'countdown.last',
  // Sale and no sale.
  'sold.hammer',
  'sold.team',
  'sold.reaction',
  'unsold.lead',
  'unsold.comfort',
  // Colour moments the demo always reaches, and the auction status.
  'callout.firstSale',
  'callout.lull',
  'between.breath',
  'between.recap',
  'status.start',
  'status.pause',
  'status.resume',
  'status.end',
];

/** Standalone name parts kept (each expands over the roster's teams / players). */
export const DEMO_NAME_PARTS: readonly string[] = ['part.player.rising', 'part.team.rising', 'part.team.calm'];

/** Standalone price parts kept, with the prices each covers (inclusive). */
export const DEMO_PRICE_PARTS: Readonly<Record<string, { min: number; max: number }>> = {
  // Every bid and sale call.
  'part.price.rising': { min: 0, max: 250 },
  // Calm openings (50-70) and the countdown / unsold-risk price of a quiet lot.
  'part.price.calm': { min: 0, max: 120 },
  // Frenzy bids and sales: only the top of a demo lot gets there.
  'part.price.peak': { min: 150, max: 250 },
};

/** Variant group of a template id (`bid.raise.calm.2` -> `bid.raise.calm`; part ids are their own group). */
export const templateGroup = (id: string) => id.replace(/\.\d+$/, '');

const variantNo = (id: string) => {
  const m = /\.(\d+)$/.exec(id);
  return m ? Number(m[1]) : 1;
};

/** The demo's templates: the first DEMO_VARIANTS of each group of DEMO_MOMENTS, the name parts and the price parts (with their alternatives). */
export function demoTemplates(book: Phrasebook): Template[] {
  const moments = new Set<string>(DEMO_MOMENTS);
  return book.templates.filter(t => {
    const g = templateGroup(t.id);
    const part = DEMO_NAME_PARTS.includes(g) || Object.hasOwn(DEMO_PRICE_PARTS, g);
    return (part || moments.has(t.moment)) && variantNo(t.id) <= DEMO_VARIANTS;
  });
}

/**
 * The demo inventory over a roster (already limited to the names the demo speaks: the auction pool
 * and the teams). Same item shape and order rules as `buildInventory`.
 */
export function buildDemoInventory(book: Phrasebook, roster: CommentaryRoster): InventoryItem[] {
  const keep = demoTemplates(book);
  const isPrice = (t: Template) => Object.hasOwn(DEMO_PRICE_PARTS, templateGroup(t.id));
  const out = buildInventory({ ...book, templates: keep.filter(t => !isPrice(t)) }, roster);
  for (const t of keep) {
    if (!isPrice(t)) continue;
    const range = DEMO_PRICE_PARTS[templateGroup(t.id)];
    const prices = roster.prices.filter(p => p >= range.min && p <= range.max);
    out.push(...buildInventory({ ...book, templates: [t] }, { ...roster, prices }));
  }
  return out;
}
