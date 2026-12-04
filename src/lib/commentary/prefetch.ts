/**
 * Which commentary clips to have decoded next (the clip library holds about 320 decoded clips; the
 * whole tournament is about 1000): most likely first, from the auction state. Pure.
 *
 * In a lot: the price neighbourhood and every team (the bid calls), then the countdown and sold
 * forms, bid phrases and callouts for the levels around the current one, the player in the ring,
 * storylines. Between lots: the nomination parts and every upcoming player's name lines. Before
 * the randomiser (nobody left to draw): its lines and the unsold players' names.
 */
import type { IntensityLevel } from '@/features/auction/live/intensity';
import type { CommentaryLine, VoiceRef } from './types';
import { fillText, slotsOf, type LevelKey, type Phrasebook, type SlotValues, type Template } from './phrasebook';
import { ML_POSITION_WORDS, type CommentaryRoster, type RosterPlayer } from './roster';
import { mlPriceWord } from './numbers.ml';

export interface PrefetchState {
  /** A player is in the ring. */
  inLot: boolean;
  playerId: string | null;
  /** Current price (or the opening price before the first bid). */
  amount: number | null;
  level: IntensityLevel;
  hush: boolean;
  /** Players still to be drawn. */
  upcoming: string[];
  /** Unsold players (the randomiser places them once nobody is left to draw). */
  unsold: string[];
}

const BAND: Record<LevelKey, LevelKey[]> = {
  calm: ['calm', 'building'],
  building: ['calm', 'building', 'heated'],
  heated: ['building', 'heated', 'frenzy', 'hush'],
  frenzy: ['heated', 'frenzy'],
  hush: ['hush', 'calm', 'heated'],
};

const playerValues = (p: RosterPlayer): SlotValues => ({
  player: p.spoken,
  ...(p.orgSpoken ? { org: p.orgSpoken } : {}),
  ...(p.position ? { position: ML_POSITION_WORDS[p.position] } : {}),
});

/** Single-part lines to prefetch, most likely first, deduplicated, at most `max`. */
export function commentaryPrefetch(book: Phrasebook, roster: CommentaryRoster, s: PrefetchState, max = 240): CommentaryLine[] {
  const out: CommentaryLine[] = [];
  const seen = new Set<string>();
  const add = (t: Template | undefined, values: SlotValues = {}) => {
    if (!t || out.length >= max) return;
    const text = fillText(t.text, values);
    if (!text) return;
    const k = `${t.ref}|${text}`;
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ kind: 'color', parts: [{ text, ref: t.ref as VoiceRef }], level: 'calm', sources: [t.id] });
  };
  const byId = new Map(book.templates.map(t => [t.id, t]));
  const band = BAND[s.hush ? 'hush' : s.level];
  const fits = (t: Template) => !t.levels.length || t.levels.some(l => band.includes(l));
  /** Every generic (slot-free) template of these moments that fits the level band. */
  const generic = (prefix: string) => {
    for (const t of book.templates) if (t.moment.startsWith(prefix) && fits(t) && !slotsOf(t.text).length) add(t);
  };
  const forTeams = (id: string) => {
    for (const tm of roster.teams) add(byId.get(id), { team: tm.spoken });
  };
  const forPlayer = (p: RosterPlayer | undefined, moments: string[]) => {
    if (!p) return;
    for (const t of book.templates) {
      if (!moments.includes(t.moment)) continue;
      const v = playerValues(p);
      if (slotsOf(t.text).every(sl => v[sl])) add(t, v);
    }
  };
  const players = new Map(roster.players.map(p => [p.id, p]));
  const price = (id: string, amount: number) => {
    const w = roster.prices.includes(amount) ? mlPriceWord(amount) : null;
    if (w) add(byId.get(id), { price: w });
  };
  const hot = s.level === 'heated' || s.level === 'frenzy';

  if (s.inLot) {
    const ladder = roster.prices;
    const at = Math.max(0, ladder.findIndex(p => p >= (s.amount ?? 0)));
    for (let i = at; i < Math.min(ladder.length, at + 7); i++) {
      price('part.price.rising', ladder[i]);
      if (hot) price('part.price.peak', ladder[i]);
    }
    forTeams('part.team.rising');
    if (hot) forTeams('part.team.peak');
    for (let i = at; i < Math.min(ladder.length, at + 3); i++) price('part.price.calm', ladder[i]);
    forTeams('part.team.calm');
    generic('countdown.');
    generic('sold.hammer');
    generic('sold.reaction');
    if (!hot) for (const t of book.templates) if (t.moment === 'sold.team') forTeams(t.id);
    generic('bid.');
    generic('callout.');
    forPlayer(players.get(s.playerId ?? ''), ['part.player', 'part.org']);
    generic('story.');
    generic('between.');
    generic('unsold.');
  } else {
    generic('nominate.intro');
    generic('nominate.base');
    for (const t of book.templates) if (t.moment === 'nominate.position' && fits(t)) add(t);
    for (const t of book.templates) if (t.moment === 'story.progress') add(t);
    for (const amount of new Set(roster.prices.slice(0, 3))) price('part.price.calm', amount);
    const next = s.upcoming.length ? s.upcoming : [];
    for (const id of next) forPlayer(players.get(id), ['part.player']);
    for (const id of next) forPlayer(players.get(id), ['nominate.name', 'nominate.origin']);
    if (!next.length && s.unsold.length) {
      generic('randomiser.');
      forTeams('part.team.rising');
      for (const id of s.unsold) forPlayer(players.get(id), ['part.player']);
    }
    generic('between.');
    generic('story.');
    generic('status.');
  }
  return out;
}

