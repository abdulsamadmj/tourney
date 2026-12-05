/**
 * The demo inventory (`scripts/narration/sync.ts --demo`): the smallest set of clips that makes a
 * short offline demo auction sound like the real commentary, because rendering costs minutes per
 * clip on a laptop. A subset of the full inventory (inventory.ts), never new text, so every demo
 * clip is also a production clip for the same voice and spellings.
 *
 *  - Prices: the standalone price parts over the ladder, capped where the demo autopilot really
 *    goes (openings 50-70, raises of 1-3 increments, 3-8 bids: finals mostly 100-250).
 *  - Names: "{player}!" for the auction pool, "ടീം {team}!" / "ടീം {team}..." for every team, and
 *    one "ടീം {team} സ്വന്തമാക്കി" sentence per team (the calm sale).
 *  - Lines: the first one or two variants of each core moment (nomination, bids, countdown, sale,
 *    unsold, start, lull, first sale, between lots), mostly at the calm / building levels where a
 *    demo spends its time. No storylines, no rare callouts, no organisations or position sentences
 *    per player.
 *
 * The player speaks only rendered parts in the demo (CommentaryRuntime `onlyRendered`), so a moment
 * left out here is just silent, or the line is said without that part.
 */
import { buildInventory, type InventoryItem } from './inventory';
import type { Phrasebook, Template } from './phrasebook';
import type { CommentaryRoster } from './roster';

/** Variant groups (template id without its `.n`) and how many of their first variants to keep. */
export const DEMO_GROUPS: Readonly<Record<string, number>> = {
  // Nomination: intro, opening-price phrase, position (short form at building and above, a calm colour line).
  'nominate.intro.calm': 2,
  'nominate.intro.building': 1,
  'nominate.intro.heated': 1,
  'nominate.base.calm': 1,
  'nominate.base.short': 1,
  'nominate.position.gk.short': 1,
  'nominate.position.def.short': 1,
  'nominate.position.mid.short': 1,
  'nominate.position.fwd.short': 1,
  'nominate.position.allrounder.short': 1,
  // Bids.
  'bid.first.calm': 2,
  'bid.first.building': 1,
  'bid.first.heated': 1,
  'bid.raise.calm': 2,
  'bid.raise.building': 2,
  'bid.raise.heated': 1,
  'bid.war.calm': 1,
  'bid.war.building': 1,
  'bid.war.heated': 1,
  'bid.jump.calm': 1,
  'bid.jump.building': 1,
  // Countdown.
  'countdown.once.calm': 2,
  'countdown.once.hot': 1,
  'countdown.once.hush': 1,
  'countdown.twice.calm': 2,
  'countdown.twice.hot': 1,
  'countdown.twice.hush': 1,
  'countdown.last': 1,
  // Sale and no sale.
  'sold.hammer.calm': 2,
  'sold.hammer.hot': 1,
  'sold.team': 1,
  'sold.reaction.calm': 2,
  'sold.reaction.building': 1,
  'sold.reaction.heated': 1,
  'unsold.lead': 1,
  'unsold.comfort': 1,
  // A few colour moments the demo always reaches.
  'callout.firstsale': 1,
  'callout.lull': 1,
  'status.start': 1,
  'between.breath': 1,
  'between.recap': 1,
};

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

/** The demo's templates: the kept variants of DEMO_GROUPS, the name parts and the price parts. */
export function demoTemplates(book: Phrasebook): Template[] {
  return book.templates.filter(t => {
    if (DEMO_NAME_PARTS.includes(t.id) || Object.hasOwn(DEMO_PRICE_PARTS, t.id)) return true;
    const g = templateGroup(t.id);
    return Object.hasOwn(DEMO_GROUPS, g) && variantNo(t.id) <= DEMO_GROUPS[g];
  });
}

/**
 * The demo inventory over a roster (already limited to the names the demo speaks: the auction pool
 * and the teams). Same item shape and order rules as `buildInventory`.
 */
export function buildDemoInventory(book: Phrasebook, roster: CommentaryRoster): InventoryItem[] {
  const keep = demoTemplates(book);
  const words = keep.filter(t => !Object.hasOwn(DEMO_PRICE_PARTS, t.id));
  const out = buildInventory({ ...book, templates: words }, roster);
  for (const t of keep) {
    if (!Object.hasOwn(DEMO_PRICE_PARTS, t.id)) continue;
    const range = DEMO_PRICE_PARTS[t.id];
    const prices = roster.prices.filter(p => p >= range.min && p <= range.max);
    out.push(...buildInventory({ ...book, templates: [t] }, { ...roster, prices }));
  }
  return out;
}
