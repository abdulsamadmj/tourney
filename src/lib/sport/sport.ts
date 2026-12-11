/**
 * The sports a tournament can be (tournaments.sport, migration 0022; docs/design/BADMINTON.md).
 * Chosen when the tournament is created and never changed. Every screen asks `sportOf` and the
 * feature flags here instead of testing the sport name, so a third sport is one more row. Pure.
 */
export const SPORTS = ['football', 'badminton'] as const;
export type Sport = (typeof SPORTS)[number];

export const sportOf = (t: { sport?: string | null } | null | undefined): Sport => (t?.sport === 'badminton' ? 'badminton' : 'football');
export const isSport = (v: unknown): v is Sport => typeof v === 'string' && (SPORTS as readonly string[]).includes(v);

export interface SportFeatures {
  /** Player auction, randomiser and squad reveal. */
  auction: boolean;
  /** Captains (sign-in links, wallets, lineups). */
  captains: boolean;
  /** Captain lineups on a pitch. */
  lineups: boolean;
  /** A running match clock with halves (football); badminton is scored rally by rally. */
  clock: boolean;
  /** Goals, assists and cards. */
  cards: boolean;
  /** Events (categories: Men's Singles, Mixed Doubles...), each its own draw. */
  categories: boolean;
  /**
   * Squads: a team of many players with positions (GK/DEF/MID/FWD), jersey numbers and ratings.
   * A badminton entry is one or two players with none of these (players.position is stored as
   * ALL_ROUNDER, never shown).
   */
  squads: boolean;
}

export const SPORT_FEATURES: Record<Sport, SportFeatures> = {
  football: { auction: true, captains: true, lineups: true, clock: true, cards: true, categories: false, squads: true },
  badminton: { auction: false, captains: false, lineups: false, clock: false, cards: false, categories: true, squads: false },
};

export const featuresOf = (t: { sport?: string | null } | null | undefined): SportFeatures => SPORT_FEATURES[sportOf(t)];

/** Words the screens use. */
export const SPORT_WORDS: Record<Sport, { name: string; team: string; teams: string; venue: string; venues: string; match: string }> = {
  football: { name: 'Football', team: 'Team', teams: 'Teams', venue: 'Pitch', venues: 'Pitches', match: 'Match' },
  badminton: { name: 'Badminton', team: 'Entry', teams: 'Entries', venue: 'Court', venues: 'Courts', match: 'Match' },
};

export const wordsOf = (t: { sport?: string | null } | null | undefined) => SPORT_WORDS[sportOf(t)];
