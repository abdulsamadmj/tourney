import type React from 'react';
// Relative (the Worker's tsconfig has no `@/` alias); pure types only.
import type { LiveMatch } from '../../matchday/contract';
/**
 * Tournament format engine + live draw: shared contract (docs/design/TOURNAMENT_FORMAT.md).
 *
 * Owner brief (2026-12-06): "change the auction dashboard to a tournament dashboard (auction, squad
 * reveal and whatnot); proper format setup (knockout, groups then knockout, league) with which
 * positions advance; for our tournament: 2 groups of 4, top 2 to semi-finals, then losers final and
 * final; a group/knockout draw where each position is allotted randomly on each try, with the same
 * kind of animations as the randomiser and squad reveal; after the group draw generate fixtures; after
 * group matches, a knockout draw just like the group draw."
 *
 * Pure types and constants only. Engine: src/lib/tournament/format/*.ts (pure, shared by the Worker
 * and the demo store). Server: AuctionRoom draw ops. Screens: src/features/tournament/live/**.
 */

/* ------------------------------------------------------------------ format configuration */

export type FormatType = 'groups_knockout' | 'knockout' | 'league';

/** Ranking criteria, applied in order (a tie on all of them ends with `lots`, a fair random draw). */
export type Tiebreaker =
  | 'points'
  | 'goal_difference'
  | 'goals_for'
  | 'h2h_points' // points in matches between the tied teams only
  | 'h2h_goal_difference'
  | 'h2h_goals_for'
  | 'wins'
  | 'fair_play' // fewer card points (yellow 1, red 3)
  | 'lots';

/** FIFA World Cup order (overall first, then head-to-head among the tied teams). */
export const DEFAULT_TIEBREAKERS: Tiebreaker[] = ['points', 'goal_difference', 'goals_for', 'h2h_points', 'h2h_goal_difference', 'h2h_goals_for', 'fair_play', 'lots'];

/** How a level knockout match is decided. */
export type KnockoutDecider = 'penalties' | 'extra_time_then_penalties';

/** How group qualifiers are paired in the first knockout round. */
export type BracketMode =
  | 'drawn' // a live knockout draw: group winners drawn, each against a drawn runner-up (rules below)
  | 'fixed' // standard crossover: A1 v B2, B1 v A2 (generally: W(g) v RU(g+1))
  /** The admin's pairs (presetPairs; default the crossover). No knockout draw: the knockout
   *  fixtures are made with the group fixtures (placeholders "1A" v "2B") and their teams fill in
   *  from the final standings when the last group match is finalised (stage -> knockout). */
  | 'preset';

/** How teams are seeded into pots for the group draw. */
export type PotSeeding = 'random' | 'auction_spend' | 'manual';

export interface FormatConfig {
  type: FormatType;
  /** groups_knockout: number of groups (2 for the owner's tournament). */
  groups: number;
  /** groups_knockout: teams advancing from each group (2). */
  advancePerGroup: number;
  /** Round robin legs (1 = each pair once). */
  legs: 1 | 2;
  /** knockout rounds: play a third-place match ("losers final") between the semi-final losers. */
  thirdPlace: boolean;
  bracket: BracketMode;
  /** Additive (preset bracket): the first-round ties in order (SF1, SF2... / QF1...), each
   *  [home, away] standings slots, e.g. [["1A", "2B"], ["1B", "2A"]]. Absent = the crossover. */
  presetPairs?: [SlotLabel, SlotLabel][];
  /** Group draw rule (drawn bracket only): a group winner never meets a team from its own group. */
  avoidSameGroup: boolean;
  seeding: PotSeeding;
  /** manual seeding: team ids in pot order (pot 1 first). */
  manualPots?: string[][];
  tiebreakers: Tiebreaker[];
  knockoutDecider: KnockoutDecider;
  /** Points per result (also tournament_settings.points_win/draw/loss, kept in sync). */
  points: { win: number; draw: number; loss: number };
  /** Scheduling. */
  schedule: {
    /** ISO local date-time of the first kick-off (default: tournament date + start time, else 09:00). */
    start?: string | null;
    /** Pitches played in parallel (each slot fills every pitch). */
    pitches: number;
    /** Pitch names, e.g. ["Turf 1", "Turf 2"]; defaults to "Turf n". */
    pitchNames?: string[];
    matchMinutes: number;
    breakMinutes: number;
    /** Minimum slots a team rests between its matches (1 = never back to back when avoidable). */
    minRestSlots: number;
    /** Additive (engine): minutes east of UTC of the venue (330 = IST), used when `start` has no
     *  offset and for the default start (tournament date + start time). saveFormat fills it from the
     *  browser when absent. Missing = 0 (UTC). */
    utcOffsetMinutes?: number;
    /** Additive (match days): the windows the tournament is played in, venue local time, in order.
     *  When set, the whole tournament (group slots, the knockout draw gap, knockout slots with the
     *  losers' final before the final) is planned into them (src/lib/tournament/format/schedule.ts):
     *  day 1 fills first, a match never runs past a window's end. Absent or empty = the classic
     *  schedule (sequential slots from `start`). Owner: [{ date: '2026-12-13', start: '18:00', end: '22:00' }]. */
    days?: MatchDay[] | null;
    /** Additive (match days): `fit` (default) spreads the spare time evenly as breaks so the final
     *  ends at or just before the last window's end; `fixed` uses breakMinutes. */
    breakMode?: BreakMode;
    /** Additive (match days): minutes kept free after the last group match for the live knockout
     *  draw and the fixtures reveal (default DEFAULT_KNOCKOUT_GAP_MINUTES). */
    knockoutGapMinutes?: number;
  };
}

/** A match day window, venue local time: date 'YYYY-MM-DD', start / end 'HH:mm' (end after start). */
export interface MatchDay {
  date: string;
  start: string;
  end: string;
}

export type BreakMode = 'fit' | 'fixed';

/** Default minutes kept for the knockout draw + fixtures reveal between the group stage and the knockouts. */
export const DEFAULT_KNOCKOUT_GAP_MINUTES = 15;

/** The owner's tournament: 2 groups of 4, top 2 to drawn semis, losers final, final. */
export const OWNER_FORMAT: FormatConfig = {
  type: 'groups_knockout',
  groups: 2,
  advancePerGroup: 2,
  legs: 1,
  thirdPlace: true,
  bracket: 'drawn',
  avoidSameGroup: true,
  seeding: 'random',
  tiebreakers: DEFAULT_TIEBREAKERS,
  knockoutDecider: 'penalties',
  points: { win: 3, draw: 1, loss: 0 },
  schedule: { pitches: 1, matchMinutes: 20, breakMinutes: 10, minRestSlots: 1 },
};

/** Stored at tournament_settings.extra_settings.format (validated server-side; merged like theme). */
export type StoredFormat = Partial<FormatConfig>;

/* ------------------------------------------------------------------ tournament stage */

/**
 * Where the tournament is, after the auction phases (auctions.phase keeps auction / randomiser /
 * squad_reveal / done). Stored in table tournament_flow (migration 0016), one row per tournament.
 */
export type TournamentStage =
  | 'setup' // before / during the auction
  | 'group_draw' // live group draw running
  | 'group_stage' // group fixtures generated and being played
  | 'knockout_draw' // live knockout draw running (or the fixed bracket being revealed)
  | 'knockout' // knockout matches being played
  | 'league' // league fixtures being played (type league)
  | 'completed'; // final played (or league finished)

/** Slot labels: group positions "A1".."B4" (draw order within the group), standings "1A","2B",
 *  knockout feeds "W:SF1" / "L:SF1" (winner / loser of match code SF1). */
export type SlotLabel = string;

/* ------------------------------------------------------------------ draws */

export interface GroupDrawPick {
  seq: number;
  team_id: string;
  group_id: string;
  /** Group letter and position, e.g. "A", 2 -> shown as A2. */
  group_name: string;
  position: number;
  pot: number;
  at: string;
  by: string | null;
  /** Additive (engine): the team was the last ball of its pot ("automatically to Group X"). */
  forced?: boolean;
}

export interface GroupDrawState {
  kind: 'group_draw';
  /** Pots of team ids still to draw (pot 1 first); random seeding = one pot. */
  pots: string[][];
  groups: { id: string; name: string }[];
  picks: GroupDrawPick[];
  /** Which group the next drawn team goes to: groups take turns (A, B, A, B, ...). The team's
   *  position in that group is drawn at random among its free positions (seeded pots: pot 1 always
   *  takes position 1, as in the World Cup draw). The last team of a pot / the draw is forced and
   *  shown as "automatically to Group X". */
  next_group_index: number;
  done: boolean;
  started_at: string;
  /** Additive (fixtures reveal): when the admin last asked every screen to replay the fixtures
   *  reveal (op fixtures_replay, ISO). Kept on the finished draw's state, no migration. */
  fixtures_replay_at?: string;
  /** Additive (op draw_replay): see KnockoutDrawState.group_replay. */
  group_replay?: GroupDrawState;
}

export interface KnockoutTie {
  /** Match code, e.g. "SF1". */
  code: string;
  home: { team_id: string; slot: SlotLabel } | null;
  away: { team_id: string; slot: SlotLabel } | null;
}

export interface KnockoutDrawPick {
  seq: number;
  team_id: string;
  slot: SlotLabel; // standings slot, e.g. "1A"
  tie: string; // match code
  side: 'home' | 'away';
  at: string;
  by: string | null;
  /** Additive (engine): the pot the qualifier came from (undo puts it back there). */
  pot?: 'winners' | 'runners';
  /** Additive (engine): the pick had a single possible team ("automatically ..."). */
  forced?: boolean;
}

export interface KnockoutDrawState {
  kind: 'knockout_draw';
  mode: BracketMode;
  /** Qualifiers by standings slot, e.g. { "1A": teamId, "2A": ..., "1B": ..., "2B": ... }. */
  qualifiers: Record<SlotLabel, string>;
  /** Remaining winners / runners-up to draw (drawn mode). */
  winnersPot: SlotLabel[];
  runnersPot: SlotLabel[];
  ties: KnockoutTie[];
  picks: KnockoutDrawPick[];
  done: boolean;
  started_at: string;
  /** Additive (engine): the same-group rule is in force (false when the format turns it off or no
   *  complete draw could respect it). */
  avoidSameGroup?: boolean;
  /** Additive (engine): first-round ties that are byes (the tie's home qualifier goes straight
   *  through; away stays null). Placed before the first pick, best-ranked qualifiers first. */
  byes?: string[];
  /** Additive (fixtures reveal): see GroupDrawState.fixtures_replay_at. */
  fixtures_replay_at?: string;
  /** Additive (op draw_replay): the group draw played again on every screen, a copy of it with a
   *  new started_at and its picks re-timed from the replay (AUTO_PICK_STEP_MS apart), so screens see
   *  them as new picks and reveal them one by one over the draw board. Kept in no-schema JSON. */
  group_replay?: GroupDrawState;
}

export type DrawState = GroupDrawState | KnockoutDrawState;

/** Row of table tournament_flow. */
export interface TournamentFlow {
  tournament_id: string;
  stage: TournamentStage;
  draw_state: DrawState | null;
  updated_at: string;
  /** Additive (engine): the recorded drawing of lots (team ids, best first), made once with
   *  fairShuffle at the group draw start; the `lots` tiebreaker reads it so it never changes. */
  lots?: string[] | null;
  /** Additive (celebration): when the "Road to the Final" was (re)started, ISO time. Set when the
   *  final (or the last league match) is finalised and by the admin's `celebrate {action:'play'}`;
   *  null after `celebrate {action:'skip'}` (screens show the champions board at rest). Screens play
   *  the sequence from this moment, so a late joiner lands on the right beat. */
  celebrate_at?: string | null;
}

/** `celebrate` op actions: replay the Road to the Final on every screen, or skip to the champions board. */
export type CelebrateAction = 'play' | 'skip';

/* ------------------------------------------------------------------ server commands
 * POST /api/tournaments/:id/auction/:op (same AuctionRoom queue as the auction; admin only):
 *   draw_start   { kind: 'group' | 'knockout' }   group: needs teams, stage setup (auction done or
 *                not used), groups created from the format; knockout: needs every group match completed
 *                (refused with a preset bracket: 409 preset_bracket).
 *   draw_next    {}                              draw one team (fairPick); writes group_teams /
 *                                                tie slot in the same batch as draw_state.
 *   draw_auto    {}                              draw everything left (still one pick per server
 *                                                step, picks timestamped ~4 s apart so screens play
 *                                                each beat) - optional convenience.
 *   draw_undo    {}                              undo the last pick (admin mistake) while not done.
 *   draw_end     {}                              finish: group -> generate group fixtures (schedule),
 *                                                stage group_stage; knockout -> generate knockout
 *                                                matches (ties + third place + final, linked), stage
 *                                                knockout. Refused until every pick is made. With
 *                                                match days both use the one plan of schedule.ts;
 *                                                `warning` in the result when it does not fit.
 *                                                Preset bracket: the group draw_end also makes the
 *                                                knockout matches (placeholder sources "1A" v "2B");
 *                                                finalising the last group match fills their teams
 *                                                and moves the stage to knockout.
 *   draw_reset   {}                              group draw only, before any group match is played:
 *                                                clears groups, fixtures and the draw.
 *   fixtures_retime {}                           group_stage / league / knockout_draw / knockout: the
 *                                                unplayed fixtures get the kick-off times (and pitches) of
 *                                                the current schedule (match days: the plan of schedule.ts;
 *                                                else classic) after a schedule change; live / completed
 *                                                stay. Returns { retimed, warning? }.
 *   fixtures_replay {}                           group_stage / league / knockout: every screen plays the
 *                                                fixtures reveal again from now (stores
 *                                                draw_state.fixtures_replay_at; docs/design/MATCHDAY.md).
 *   knockout_sync {}                             group_stage: a preset bracket's knockout fixtures
 *                                                made, rebuilt or removed to match the format (the
 *                                                settings save); no other fixture is re-timed.
 *   draw_replay  {}                              group_stage / league / knockout_draw / knockout /
 *                                                completed: every screen plays the group draw again,
 *                                                pick by pick (draw_state.group_replay).
 *   celebrate    { action: 'play' | 'skip' }     stage completed only: play = celebrate_at now (every
 *                                                screen restarts the Road to the Final), skip =
 *                                                celebrate_at null (the champions board at rest).
 * Match results: POST /api/matches/:id/finalize gains { home_pens?, away_pens? } for a level
 * knockout match (decider = penalties): winner -> next match slot, loser -> loser_next match slot
 * (third place). When the last group match is finalised the stage stays group_stage; the admin
 * console then offers "Knockout draw" (standings are final).
 * The live snapshot gains: flow (stage + draw_state), groups (+ group_teams), standings per group,
 * matches (compact) - so the tournament dashboard and captain phones update live.
 * ------------------------------------------------------------------ */

/** Match columns added by migration 0016 (all nullable / defaulted, additive). */
export interface MatchFormatFields {
  /** Short code: "G-A-1" (group A, match 1), "SF1", "SF2", "3P", "F", "QF1", "R1-3" (league round). */
  code: string | null;
  /** Round number within the stage (group round, shown "Round n" / knockout round). */
  round: number | null;
  /** Placeholder labels until teams are known, e.g. "1A", "W:SF1", "L:SF2". */
  home_source: SlotLabel | null;
  away_source: SlotLabel | null;
  home_pens: number | null;
  away_pens: number | null;
  loser_next_match_id: string | null;
  loser_next_match_slot: 'home' | 'away' | null;
}

/* ------------------------------------------------------------------ dashboard visuals
 * The big screen ("tournament dashboard", route /t/:slug/live; /t/:slug/auction redirects) keeps
 * the auction stage and rounds visuals, and adds per-stage screens. Themes may override each one
 * (AuctionExperience.tournament?: TournamentVisuals); the shared design is the fallback.
 * ------------------------------------------------------------------ */
export interface DrawVisualProps {
  variant: 'stage' | 'phone';
  /** The pick to play (null = idle board). */
  pick: GroupDrawPick | KnockoutDrawPick | null;
  state: DrawState;
  teamsById: Record<string, { id: string; name: string; logo_url?: string | null; primary_color?: string | null; secondary_color?: string | null }>;
  /** Phone: the captain's own team (highlight / haptics). */
  myTeamId?: string | null;
  reducedMotion: boolean;
  onDone?: () => void;
}

/** Props of the stage boards shown between draw beats and during the matches. */
export interface StageBoardProps {
  variant: 'stage' | 'phone';
  stage: TournamentStage;
  state: DrawState | null;
  /** Groups with their teams in position order (A1..A4). */
  groups: { id: string; name: string; teams: { team_id: string; position: number }[] }[];
  /** Ranked standings per group id (engine output). */
  standings: Record<string, { team_id: string; played: number; won: number; drawn: number; lost: number; gf: number; ga: number; gd: number; points: number; rank: number; qualifies: boolean }[]>;
  /** Compact matches (live first, then next up, then recent). */
  matches: { id: string; code: string | null; stage: string; status: string; home_team_id: string | null; away_team_id: string | null; home_source: SlotLabel | null; away_source: SlotLabel | null; home_score: number; away_score: number; home_pens: number | null; away_pens: number | null; scheduled_at: string | null; venue: string | null; winner_team_id: string | null; /** Badminton (0022). */ category?: string | null; round?: number | null }[];
  teamsById: DrawVisualProps['teamsById'];
  format: FormatConfig;
  myTeamId?: string | null;
  reducedMotion: boolean;
}

/**
 * Props of the live match board (docs/design/MATCHDAY.md): shown instead of the stage board while a
 * match is live (one match full, two or more split), on the big screen and the captain phone.
 */
export interface LiveMatchBoardProps {
  variant: 'stage' | 'phone';
  /** On-air matches (plus one that just finished, held a while), the viewer's match first. */
  matches: LiveMatch[];
  teamsById: DrawVisualProps['teamsById'];
  /** Players by id (names, photos, jersey numbers) for the lineups and the timeline. */
  players: Record<string, { id: string; name: string; nickname?: string | null; photo_url?: string | null; jersey_number?: number | null; team_id?: string | null }>;
  myTeamId?: string | null;
  reducedMotion: boolean;
  /** `match_id:event_id` of the event whose moment is playing (highlighted on the timeline). */
  freshEventKey?: string | null;
}

/**
 * Theme overrides for the tournament dashboard (all optional; shared design is the fallback):
 *  GroupDrawReveal    one group-draw pick: the drawn team revealed (ball / card), then flies into its
 *                     group slot with a hit; ~4 s; `still` skips to the end.
 *  KnockoutDrawReveal one knockout-draw pick (a qualifier drawn into a tie side; the tie forms).
 *  DrawBoard          the board between picks: groups (or ties) filling up, pots left, whose next.
 *  GroupsBoard        group stage: tables (qualifying places marked), live / next / recent matches.
 *  BracketBoard       knockout: semis -> final (+ third place), placeholders until teams known, scores.
 *  ChampionsBoard     completed: the winner lockup, runner-up, third.
 *  FixturesReveal     the fixtures release once a draw is finished (group: round by round;
 *                     knockout: the bracket's matches), over the groups board / bracket; played from
 *                     `startedAt` so every screen shows the same beat; onDone when it has played.
 *  RoadToFinal        completed, while a celebration plays (flow.celebrate_at): the champion's whole
 *                     journey (draw, group results, table, knockout ties, the final, the squad), then
 *                     the champions board. Driven by `startedAt` (late joiners jump in); calls onDone
 *                     when over (at once when mounted after its end).
 *  LiveMatchBoard     a match is live: scoreboard, lineups, event timeline (2+ live: split view).
 *  matchAnnouncer     match-day narration overrides (src/lib/announcer/matchScript.ts moments).
 */
export interface TournamentVisuals {
  GroupDrawReveal?: React.FC<DrawVisualProps>;
  KnockoutDrawReveal?: React.FC<DrawVisualProps>;
  DrawBoard?: React.FC<StageBoardProps>;
  GroupsBoard?: React.FC<StageBoardProps>;
  BracketBoard?: React.FC<StageBoardProps>;
  ChampionsBoard?: React.FC<StageBoardProps>;
  /** Additive (fixtures reveal). */
  FixturesReveal?: React.FC<FixturesRevealProps>;
  RoadToFinal?: React.FC<RoadToFinalProps>;
  LiveMatchBoard?: React.FC<LiveMatchBoardProps>;
  matchAnnouncer?: MatchAnnouncerFlavour;
}

/**
 * Props of the fixtures reveal (docs/design/MATCHDAY.md, "fixture lotting"). Every screen derives the
 * same `startedAt` from the live flow (when the draw was finished, or the admin's replay), so a late
 * or reloaded screen joins at the right beat; a reveal already over renders nothing and calls onDone.
 */
export interface FixturesRevealProps {
  variant: 'stage' | 'phone';
  /** group: the group stage (or league) fixtures; knockout: the knockout matches. */
  kind: 'group' | 'knockout';
  /** Epoch ms the reveal started at (stage clock). */
  startedAt: number;
  matches: StageBoardProps['matches'];
  groups: StageBoardProps['groups'];
  format: FormatConfig;
  teamsById: DrawVisualProps['teamsById'];
  /** Phone: the captain's own team (its fixtures glow, vibrate, "your first match"). */
  myTeamId?: string | null;
  reducedMotion: boolean;
  onDone?: () => void;
}

/** A player of the champions' squad for the parade (no ratings). */
export interface RoadSquadPlayer {
  id: string;
  full_name: string;
  nickname?: string | null;
  photo_url?: string | null;
  position?: string | null;
  captain: boolean;
}

export interface RoadToFinalProps extends StageBoardProps {
  /** flow.celebrate_at as epoch ms (server time). */
  startedAt: number;
  /** Every team's squad (captain first) by team id; the champion's is paraded (missing = no parade). */
  squads: Record<string, RoadSquadPlayer[]>;
  /** The sequence is over (the screen shows the champions board). */
  onDone?: () => void;
}

/**
 * Match-day narration overrides: moment id (src/lib/announcer/matchScript.ts MatchMomentId) -> a
 * function of that moment's context returning line variants. A `Partial<MatchScript>` fits.
 */
export type MatchAnnouncerFlavour = { [moment: string]: ((ctx: never) => string[]) | undefined };

/* ------------------------------------------------------------------ client data + commands
 * src/features/tournament/live/useTournamentLive.ts and commands.ts (owned by the engine agent;
 * stubs committed with this contract so screens can be built in parallel).
 * ------------------------------------------------------------------ */
export interface TournamentLive {
  loading: boolean;
  flow: TournamentFlow | null;
  format: FormatConfig;
  groups: StageBoardProps['groups'];
  standings: StageBoardProps['standings'];
  matches: StageBoardProps['matches'];
  /** True when every group match is completed (the admin may start the knockout draw). */
  groupStageComplete: boolean;
}

export type DrawOp = 'draw_start' | 'draw_next' | 'draw_auto' | 'draw_undo' | 'draw_end' | 'draw_reset' | 'fixtures_replay' | 'fixtures_retime' | 'draw_replay' | 'knockout_sync';
