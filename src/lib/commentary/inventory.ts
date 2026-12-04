/**
 * Clip inventory: every concrete `{ text, ref }` the director could ever output for a tournament,
 * expanded from the phrasebook over the roster (teams, players, organisations, the price ladder)
 * and deduplicated. The voice pipeline renders exactly this list; the director only fills
 * templates from the same roster, so its output is always inside it (tested over replays).
 */
import type { VoiceRef } from './types';
import { fillText, slotsOf, type Phrasebook, type SlotValues, type Template } from './phrasebook';
import { mlPriceWord } from './numbers.ml';
import { ML_POSITION_WORDS, POSITIONS, type CommentaryRoster } from './roster';

export interface InventoryItem {
  text: string;
  ref: VoiceRef;
  /** Template ids that produce this exact clip. */
  sources: string[];
}

/** Dedup key of a clip (the voice id is added by `clipKey` when rendering). */
export const inventoryKey = (ref: VoiceRef, text: string) => `${ref}|${text}`;

/** Slot values a template expands over (one entry per concrete clip). */
export function expansionsOf(t: Template, roster: CommentaryRoster): SlotValues[] {
  const slots = slotsOf(t.text);
  if (!slots.length) return [{}];
  if (slots.includes('price')) return roster.prices.map(p => ({ price: mlPriceWord(p) ?? '' })).filter(v => v.price);
  if (slots.includes('player') || slots.includes('org') || t.perEntity === 'player') {
    const out: SlotValues[] = [];
    for (const p of roster.players) {
      const v: SlotValues = { player: p.spoken };
      if (p.orgSpoken) v.org = p.orgSpoken;
      if (p.position) v.position = ML_POSITION_WORDS[p.position];
      if (slots.every(s => v[s])) out.push(v);
    }
    return out;
  }
  if (slots.includes('team')) return roster.teams.map(t => ({ team: t.spoken }));
  if (slots.includes('position')) return POSITIONS.map(p => ({ position: ML_POSITION_WORDS[p] }));
  return [];
}

/** Every clip the director could say for this roster, deduplicated by (ref, text), in phrasebook order. */
export function buildInventory(book: Phrasebook, roster: CommentaryRoster): InventoryItem[] {
  const byKey = new Map<string, InventoryItem>();
  for (const t of book.templates) {
    for (const values of expansionsOf(t, roster)) {
      const text = fillText(t.text, values);
      if (!text) continue;
      const key = inventoryKey(t.ref, text);
      const have = byKey.get(key);
      if (have) {
        if (!have.sources.includes(t.id)) have.sources.push(t.id);
      } else byKey.set(key, { text, ref: t.ref, sources: [t.id] });
    }
  }
  return [...byKey.values()];
}

/** Set of `ref|text` keys, for membership checks. */
export function inventoryKeys(items: readonly InventoryItem[]): Set<string> {
  return new Set(items.map(i => inventoryKey(i.ref, i.text)));
}

export interface InventoryStats {
  total: number;
  byRef: Record<VoiceRef, number>;
  /** Clips by what they depend on. */
  byKind: { generic: number; price: number; team: number; player: number };
  /** Total characters (rendering cost estimate). */
  chars: number;
}

export function inventoryStats(book: Phrasebook, items: readonly InventoryItem[]): InventoryStats {
  const tpl = new Map(book.templates.map(t => [t.id, t]));
  const byRef: Record<VoiceRef, number> = { calm: 0, rising: 0, peak: 0 };
  const byKind = { generic: 0, price: 0, team: 0, player: 0 };
  let chars = 0;
  for (const i of items) {
    byRef[i.ref]++;
    chars += i.text.length;
    const slots = slotsOf(tpl.get(i.sources[0])?.text ?? '');
    if (slots.includes('price')) byKind.price++;
    else if (slots.includes('team')) byKind.team++;
    else if (slots.includes('player') || slots.includes('org')) byKind.player++;
    else byKind.generic++;
  }
  return { total: items.length, byRef, byKind, chars };
}
