/**
 * Phrasebook model: reviewed templates with slots, and the pure helpers that fill them.
 * docs/design/MALAYALAM_COMMENTARY.md section 2.3.
 *
 * Grammar rule (Malayalam case suffixes): a name slot is never joined to a suffix. A slot either
 * stands alone as its own clip part ("ടീം {team}!", "{player}!", "{price}!"), or the template is
 * marked `perEntity` and the name sits in the nominative inside the sentence ("ടീം {team}
 * സ്വന്തമാക്കി!", "{org} എന്ന തട്ടകത്തിൽ നിന്ന്..."), so the whole sentence is rendered once per
 * entity. `validatePhrasebook` enforces both.
 */
import type { IntensityLevel } from '@/features/auction/live/intensity';
import { normaliseText, type VoiceRef } from './types';

/** A level a template fits: the tracker's levels plus `hush` (the room went quiet after a fight). */
export type LevelKey = IntensityLevel | 'hush';
export const LEVEL_KEYS: readonly LevelKey[] = ['calm', 'building', 'heated', 'frenzy', 'hush'];

export type Slot = 'team' | 'player' | 'price' | 'org' | 'position';
export const SLOTS: readonly Slot[] = ['team', 'player', 'price', 'org', 'position'];

/** Phrasebook moments. `part.*` are the standalone slot parts reused everywhere. */
export const MOMENTS = [
  'part.price',
  'part.team',
  'part.player',
  'part.org',
  'nominate.intro',
  'nominate.origin',
  'nominate.name',
  'nominate.position',
  'nominate.base',
  'bid.first',
  'bid.raise',
  'bid.war',
  'bid.jump',
  'countdown.once',
  'countdown.twice',
  'countdown.last',
  'sold.hammer',
  'sold.team',
  'sold.reaction',
  'unsold.lead',
  'unsold.comfort',
  'callout.record',
  'callout.lateBid',
  'callout.allIn',
  'callout.statement',
  'callout.newEntrant',
  'callout.duel',
  'callout.reentry',
  'callout.milestone',
  'callout.lull',
  'callout.unsoldRisk',
  'callout.anyone',
  'callout.firstSale',
  'callout.purseLow',
  'story.need',
  'story.needHook',
  'story.needBidder',
  'story.needMany',
  'story.purse',
  'story.rivalry',
  'story.streak',
  'story.bargain',
  'story.overpay',
  'story.reunion',
  'story.first',
  'story.progress',
  'story.silent',
  'between.breath',
  'between.recap',
  'randomiser.intro',
  'randomiser.reveal',
  'randomiser.outro',
  'status.start',
  'status.pause',
  'status.resume',
  'status.end',
] as const;
export type Moment = (typeof MOMENTS)[number];

export type TagValue = string | number;

export interface Template {
  /** Stable id (review sheet, logs, tests). Never reuse an id for a different line. */
  id: string;
  moment: Moment;
  /** Levels this template fits (empty: any level). */
  levels: readonly LevelKey[];
  /** Reference recording it is rendered with. */
  ref: VoiceRef;
  /** Malayalam text with slots ({team}, {player}, {price}, {org}, {position}). */
  text: string;
  /** English meaning, for the owner's and the native reviewer's sheet. */
  gloss: string;
  /** The slot sits inside a sentence (nominative), so the line is rendered once per entity. */
  perEntity?: 'team' | 'player';
  /** Filters (position, late, ordinal, beat, variant…): a pool query must match them exactly. */
  tags?: Readonly<Record<string, TagValue>>;
  /** Reviewer note (uncertain wording, a form to check). */
  note?: string;
}

export interface Phrasebook {
  lang: 'ml';
  /** Bump when lines change (part of the review sheet header). */
  version: string;
  templates: readonly Template[];
}

/** Slot values for one expansion (Malayalam spoken forms). */
export type SlotValues = Partial<Record<Slot, string>>;

const SLOT_RE = /\{(team|player|price|org|position)\}/g;

/** Slots a text uses, in order of first use. */
export function slotsOf(text: string): Slot[] {
  const out: Slot[] = [];
  for (const m of text.matchAll(SLOT_RE)) if (!out.includes(m[1] as Slot)) out.push(m[1] as Slot);
  return out;
}

/** Fill slots and normalise (same normalisation as the clip key). Null when a slot has no value. */
export function fillText(text: string, values: SlotValues): string | null {
  let missing = false;
  const out = text.replace(SLOT_RE, (_, s: Slot) => {
    const v = values[s];
    if (v == null || !v.trim()) {
      missing = true;
      return '';
    }
    return v.trim();
  });
  return missing ? null : normaliseText(out);
}

/** A template is a standalone slot part: only the slot, an optional "ടീം" before it, and punctuation. */
export function isStandaloneSlot(text: string): boolean {
  const rest = text.replace(SLOT_RE, '').replace(/ടീം/g, '').replace(/[\s!?.…,]/g, '');
  return slotsOf(text).length === 1 && rest === '';
}

/** Malayalam letters and signs (U+0D00–U+0D7F). */
const ML_CHAR = /[ഀ-ൿ]/;

/**
 * Problems in a phrasebook (empty when valid): duplicate ids, unknown moments / levels, slots
 * glued to Malayalam letters (a suffix on a name), several entity kinds in one template, a price
 * inside a sentence, a sentence with a name slot that is not marked `perEntity`.
 */
export function validatePhrasebook(book: Phrasebook): string[] {
  const errs: string[] = [];
  const ids = new Set<string>();
  for (const t of book.templates) {
    const at = `${t.id}: `;
    if (ids.has(t.id)) errs.push(`${at}duplicate id`);
    ids.add(t.id);
    if (!(MOMENTS as readonly string[]).includes(t.moment)) errs.push(`${at}unknown moment ${t.moment}`);
    for (const l of t.levels) if (!LEVEL_KEYS.includes(l)) errs.push(`${at}unknown level ${l}`);
    if (!t.text.trim()) errs.push(`${at}empty text`);
    if (!t.gloss.trim()) errs.push(`${at}empty gloss`);
    if (t.text !== t.text.normalize('NFC')) errs.push(`${at}text is not NFC`);
    if (/\{[^}]*\}/.test(t.text.replace(SLOT_RE, ''))) errs.push(`${at}unknown slot`);
    // A slot is never glued to a Malayalam letter (no case suffix on a name, no prefix either).
    for (const m of t.text.matchAll(SLOT_RE)) {
      const before = t.text[(m.index ?? 0) - 1] ?? ' ';
      const after = t.text[(m.index ?? 0) + m[0].length] ?? ' ';
      if (ML_CHAR.test(before) || ML_CHAR.test(after) || after === '-') errs.push(`${at}slot {${m[1]}} is joined to a letter (inflected name)`);
    }
    const slots = slotsOf(t.text);
    const entityKinds = new Set(slots.map(s => (s === 'player' || s === 'org' ? 'player' : s)));
    if (entityKinds.has('price') && slots.length > 1) errs.push(`${at}{price} must stand alone`);
    if (entityKinds.has('team') && entityKinds.has('player')) errs.push(`${at}team and player slots in one template`);
    if (entityKinds.has('team') && slots.includes('position')) errs.push(`${at}team and position slots in one template`);
    const named = slots.filter(s => s !== 'price' && s !== 'position');
    if (named.length && !isStandaloneSlot(t.text)) {
      const want = named.includes('team') ? 'team' : 'player';
      if (t.perEntity !== want) errs.push(`${at}a name inside a sentence needs perEntity: '${want}'`);
    }
    if (t.perEntity && !named.length) errs.push(`${at}perEntity without a name slot`);
  }
  return errs;
}

/** Query for a pool: moment, level and exact tag matches. */
export interface PoolQuery {
  moment: Moment;
  level?: LevelKey | null;
  tags?: Readonly<Record<string, TagValue>>;
}

/** Indexed phrasebook for fast pool lookups. */
export class PhraseIndex {
  private byMoment = new Map<Moment, Template[]>();
  readonly byId = new Map<string, Template>();
  constructor(readonly book: Phrasebook) {
    for (const t of book.templates) {
      const list = this.byMoment.get(t.moment) ?? [];
      list.push(t);
      this.byMoment.set(t.moment, list);
      this.byId.set(t.id, t);
    }
  }

  /**
   * Templates for a moment at a level, matching every tag in the query (a template without a
   * queried tag does not match; extra template tags not in the query also do not match, so tagged
   * variants never leak into a generic pool).
   */
  pool(q: PoolQuery): Template[] {
    const list = this.byMoment.get(q.moment) ?? [];
    const want = q.tags ?? {};
    const keys = Object.keys(want);
    return list.filter(t => {
      if (q.level && t.levels.length && !t.levels.includes(q.level)) return false;
      const tt = t.tags ?? {};
      if (Object.keys(tt).length !== keys.length) return false;
      return keys.every(k => tt[k] === want[k]);
    });
  }
}
