/**
 * The match-day script: a football commentator for the public live dashboard (docs/design/MATCHDAY.md).
 * Match events and statuses (kick-off with the lineups, goals with the score and the scorer's tally,
 * cards, subs, saves, half time / full time summaries, the shoot-out) and tournament moments (draw
 * picks, fixtures revealed, the knockout stage, the champions). English only.
 *
 * Same rules as the auction script (script.ts): pure functions, 3-4 variants per moment, parts split
 * on "|" so the neural voice renders shared parts once ("Goal!", "Half time!"), one "!" per part at
 * most, no gendered pronouns, numbers spelled out (scores read "two-one", "one-all", "one-nil"), the
 * leading team's score first. Themes override any moment (TournamentVisuals.matchAnnouncer).
 *
 * Variety: RecentPicker never repeats a variant of a moment within the last few picks of that moment,
 * nor a whole line said recently, so a run of goals never sounds the same twice.
 */
import { numberWords } from './numbers';
import { capitalise, splitParts } from './script';

/* ------------------------------------------------------------------ words */

/** 0 → "nil", 2 → "two". */
export const goalsWord = (n: number) => (n <= 0 ? 'nil' : numberWords(n));

/**
 * A score as said, the higher number first: (2, 1) → "two-one", (1, 0) → "one-nil",
 * (1, 1) → "one-all", (0, 0) → "nil-nil".
 */
export function scoreWords(a: number, b: number): string {
  if (a === b) return a === 0 ? 'nil-nil' : `${numberWords(a)}-all`;
  const hi = Math.max(a, b);
  const lo = Math.min(a, b);
  return `${goalsWord(hi)}-${goalsWord(lo)}`;
}

/** Digits in a label spelled out: "Semi-final 1" → "Semi-final one". */
export const spellDigits = (s: string) => s.replace(/\d+/g, d => numberWords(Number(d)));

const ORDINAL_WORDS = ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];
export const ordinalWord = (n: number) => ORDINAL_WORDS[n] ?? `${numberWords(n)}th`;

/* ------------------------------------------------------------------ contexts */

export interface TeamsCtx {
  home: string;
  away: string;
}

/** A score with everything a line needs to say it the right way round. */
export interface ScoreCtx extends TeamsCtx {
  homeScore: number;
  awayScore: number;
  /** The team ahead (null when level). */
  leader: string | null;
  trailer: string | null;
  /** Spoken, leader first: "two-one", "one-all". */
  score: string;
  level: boolean;
  goalless: boolean;
}

export type GoalSituation = 'opener' | 'lead' | 'extend' | 'level' | 'reply';

export interface GoalCtx extends ScoreCtx {
  /** The team credited (for an own goal: the team that benefits). */
  team: string;
  opponent: string;
  /** Who scored (own goal: the unlucky player, from `opponent`). */
  scorer: string | null;
  assist: string | null;
  /** The scorer's goals in this match including this one (own goals: 0). */
  tally: number;
  situation: GoalSituation;
  minute: number;
  /** In the last minutes of the match. */
  late: boolean;
}

export interface KickoffCtx extends TeamsCtx {
  /** "Group A", "Semi-final one" (spoken), null when unknown. */
  stage: string | null;
  venue: string | null;
  homeCaptain: string | null;
  awayCaptain: string | null;
  /** Both lineups are set. */
  lineups: boolean;
}

export interface FullTimeCtx extends ScoreCtx {
  winner: string | null;
  loser: string | null;
  /** Penalty shoot-out result, winner first ("four-three"), null without one. */
  pens: string | null;
}

export interface PlayerCtx {
  team: string;
  opponent: string;
  player: string | null;
  minute: number;
}

export interface SubCtx {
  team: string;
  on: string | null;
  off: string | null;
}

export interface TickerCtx {
  team: string | null;
  player: string | null;
  note: string | null;
}

export interface ShootoutKickCtx extends ScoreCtx {
  team: string;
  taker: string | null;
  scored: boolean;
}

export interface DrawPickCtx {
  team: string;
  /** "Group A", "semi-final one" (spoken). */
  slot: string;
  knockout: boolean;
}

export interface FixturesCtx {
  count: number;
  countWords: string;
  first: TeamsCtx | null;
  knockout: boolean;
}

export interface KnockoutStartCtx {
  /** "semi-finals". */
  round: string;
  ties: TeamsCtx[];
}

type NoCtx = Record<string, never>;

export interface MatchMomentCtx {
  kickoff: KickoffCtx;
  secondHalf: ScoreCtx;
  extraTime: ScoreCtx;
  shootoutStart: ScoreCtx;
  halfTime: ScoreCtx;
  fullTime: FullTimeCtx;
  goal: GoalCtx;
  ownGoal: GoalCtx;
  penaltyGoal: GoalCtx;
  penaltyMiss: PlayerCtx;
  yellow: PlayerCtx;
  secondYellow: PlayerCtx;
  red: PlayerCtx;
  sub: SubCtx;
  save: PlayerCtx;
  chance: PlayerCtx;
  woodwork: PlayerCtx;
  foul: PlayerCtx;
  corner: PlayerCtx;
  offside: PlayerCtx;
  injury: PlayerCtx;
  custom: TickerCtx;
  shootoutKick: ShootoutKickCtx;
  groupDrawStart: NoCtx;
  knockoutDrawStart: NoCtx;
  drawPick: DrawPickCtx;
  fixturesRevealed: FixturesCtx;
  knockoutStart: KnockoutStartCtx;
  champions: { team: string };
}

export type MatchMomentId = keyof MatchMomentCtx;
export type MatchScript = { [K in MatchMomentId]: (c: MatchMomentCtx[K]) => string[] };

/* ------------------------------------------------------------------ helpers */

/** Build a ScoreCtx from names and numbers. */
export function scoreCtx(home: string, away: string, homeScore: number, awayScore: number): ScoreCtx {
  const level = homeScore === awayScore;
  return {
    home,
    away,
    homeScore,
    awayScore,
    leader: level ? null : homeScore > awayScore ? home : away,
    trailer: level ? null : homeScore > awayScore ? away : home,
    score: scoreWords(homeScore, awayScore),
    level,
    goalless: homeScore === 0 && awayScore === 0,
  };
}

/** Where the game stands, as a short sentence: "Neon Strikers lead two-one." / "Level at one-all." / "Still goalless." */
const standing = (c: ScoreCtx, i = 0): string => {
  if (c.goalless) return ['Still goalless.', 'No goals yet.', 'Nil-nil.'][i % 3];
  if (c.level) return [`Level at ${c.score}.`, `All square, ${c.score}.`, `It's ${c.score}.`][i % 3];
  return [`${c.leader} lead ${c.score}.`, `${c.leader} ahead, ${c.score}.`, `It's ${c.score} to ${c.leader}.`][i % 3];
};

/** The goal's effect on the game, leader first. */
const situationLine = (c: GoalCtx, i: number): string => {
  switch (c.situation) {
    case 'opener':
      return [`${c.team} lead ${c.score}.`, `${c.team} strike first!`, `${c.team} break the deadlock.`, `The first goal goes to ${c.team}.`][i % 4];
    case 'lead':
      return [`${c.team} lead ${c.score}!`, `${c.team} take the lead, ${c.score}.`, `${c.team} are in front, ${c.score}.`, `${c.team} edge ahead, ${c.score}.`][i % 4];
    case 'extend':
      return [`${c.team} lead ${c.score}.`, `${c.team} pull further ahead, ${c.score}.`, `It's ${c.score} to ${c.team}.`, `${c.team} make it ${c.score}.`][i % 4];
    case 'level':
      return [`Level at ${c.score}!`, `${c.team} are level, ${c.score}.`, `All square, ${c.score}!`, `${c.team} equalise, ${c.score}.`][i % 4];
    case 'reply':
    default:
      return [`${c.team} pull one back.|${c.leader} lead ${c.score}.`, `Game on!|It's ${c.score} to ${c.leader}.`, `${c.team} reply.|${c.leader} still lead ${c.score}.`, `${c.team} hit back.|${c.score} to ${c.leader}.`][i % 4];
  }
};

/** The scorer's part: the tally first ("hat-trick"), else who scored (and who set it up). */
const scorerLine = (c: GoalCtx, i: number): string | null => {
  const s = c.scorer;
  if (!s) return null;
  if (c.tally >= 4) return `That's ${numberWords(c.tally)} for ${s}!`;
  if (c.tally === 3) return [`Hat-trick for ${s}!`, `${s} completes the hat-trick!`, `That's a hat-trick for ${s}!`][i % 3];
  if (c.tally === 2) return [`That's ${s}'s second of the day.`, `${s} again!`, `${s} with a second!`, `Two for ${s} now.`][i % 4];
  if (c.assist) return [`${s}, set up by ${c.assist}.`, `${c.assist} with the assist, ${s} the finish.`, `${s} scores, ${c.assist} provides.`, `Finished by ${s}, made by ${c.assist}.`][i % 4];
  return [`${s} scores!`, `${s} with the finish.`, `Scored by ${s}.`, `${s} puts it away.`][i % 4];
};

const join = (...parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join('|');

/* ------------------------------------------------------------------ the default script */

export const defaultMatchScript: MatchScript = {
  kickoff: c => {
    const vs = `${c.home} against ${c.away}`;
    const caps = c.homeCaptain && c.awayCaptain ? `${c.homeCaptain} captains ${c.home}, ${c.awayCaptain} leads ${c.away}.` : null;
    const lineups = c.lineups ? caps ?? 'Both lineups are in.' : null;
    const where = c.stage ? `${c.stage}.` : null;
    return [
      join(`And we're under way!`, `${vs}.`, lineups),
      join(`Kick-off!`, where, `${c.home} and ${c.away}, here we go.`),
      join(where ?? `${vs}.`, lineups ?? null, `The referee gets us started!`),
      join(`We're off!`, `${vs}${c.venue ? ` on ${c.venue}` : ''}.`, lineups),
    ];
  },
  secondHalf: c => [join(`The second half is under way!`, standing(c, 0)), join(`We're back under way.`, standing(c, 1)), join(`Second half!`, standing(c, 2))],
  extraTime: c => [join(`Extra time!`, standing(c, 0)), join(`We go to extra time.`, standing(c, 1)), join(`Thirty more minutes to settle it.`, standing(c, 2))],
  shootoutStart: c => [`It's going to penalties!`, join(`Penalties it is!`, `${c.home} against ${c.away}, from the spot.`), join(`It all comes down to a shoot-out!`)],
  halfTime: c => {
    if (c.goalless) return [join(`Half time.`, `Goalless so far.`), join(`That's the break.`, `Nil-nil.`), `Half time, and nothing to separate them.`];
    if (c.level) return [join(`Half time.`, `Level at ${c.score}.`), `All square at the break, ${c.score}.`, join(`That's half time.`, `It's ${c.score}.`)];
    return [join(`Half time!`, `${c.leader} lead ${c.score}.`), `${c.leader} go in ${c.score} up at the break.`, join(`That's the break.`, `${c.leader} ahead, ${c.score}.`)];
  },
  fullTime: c => {
    if (c.pens && c.winner)
      return [join(`It's all over!`, `${c.winner} win on penalties, ${c.pens}!`), join(`Full time!`, `${c.winner} take the shoot-out, ${c.pens}.`), join(`${c.winner} win it from the spot!`, `${c.pens} on penalties.`)];
    if (c.winner) return [join(`Full time!`, `${c.winner} win ${c.score}!`), join(`It's all over!`, `${c.winner} beat ${c.loser}, ${c.score}.`), join(`The final whistle!`, `${c.winner} take it, ${c.score}.`)];
    if (c.goalless) return [join(`Full time.`, `Goalless.`), join(`It's over.`, `It ends nil-nil.`), `Full time, and nothing to separate them.`];
    return [join(`Full time.`, `It ends ${c.score}.`), join(`All over.`, `Honours even at ${c.score}.`), join(`The final whistle.`, `The points are shared, ${c.score}.`)];
  },
  goal: c => {
    const heads = ['Goal!', `Goal for ${c.team}!`, `It's in!`, c.late ? 'Late drama!' : 'What a finish!'];
    return [0, 1, 2, 3].map(i => (i % 2 === 0 ? join(heads[i], scorerLine(c, i), situationLine(c, i)) : join(heads[i], situationLine(c, i), scorerLine(c, i))));
  },
  ownGoal: c => {
    const who = c.scorer;
    return [
      join(`Own goal!`, who ? `${who} turns it into their own net.` : `${c.opponent} turn it into their own net.`, situationLine(c, 0)),
      join(`Oh no!`, who ? `An own goal from ${who}.` : `An own goal from ${c.opponent}.`, situationLine(c, 1)),
      join(`Own goal!`, `${c.opponent} gift ${c.team} a goal.`, situationLine(c, 2)),
      join(`Disaster for ${c.opponent}!`, who ? `${who} puts it past their own keeper.` : `It's an own goal.`, situationLine(c, 3)),
    ];
  },
  penaltyGoal: c => {
    const s = c.scorer;
    const extra = c.tally >= 2 && s ? (c.tally === 3 ? `Hat-trick for ${s}!` : `That's ${s}'s ${ordinalWord(c.tally)}.`) : null;
    return [
      join(`Penalty… scored!`, s ? `${s} sends the keeper the wrong way.` : null, situationLine(c, 0), extra),
      join(`From the spot… goal!`, situationLine(c, 1), extra),
      join(s ? `${s} converts the penalty!` : `${c.team} convert the penalty!`, situationLine(c, 2), extra),
      join(`Penalty… and it's in!`, situationLine(c, 3), extra),
    ];
  },
  penaltyMiss: c => {
    const p = c.player;
    return p
      ? [join(`Penalty… missed!`, `${p} can't convert.`), join(`Saved!`, `${p}'s penalty is kept out.`), join(`${p} misses from the spot!`), join(`No goal!`, `${c.team} waste the penalty.`)]
      : [join(`Penalty… missed!`), join(`No goal!`, `${c.team} waste the penalty.`), `The penalty is kept out!`];
  },
  yellow: c => {
    const p = c.player;
    return p ? [`Yellow card for ${p}.`, `${p} goes into the book.`, `A booking for ${p}, ${c.team}.`, `${p} is shown a yellow.`] : [`Yellow card, ${c.team}.`, `A booking for ${c.team}.`];
  },
  secondYellow: c => {
    const p = c.player;
    return p
      ? [join(`Second yellow!`, `${p} is off!`), join(`${p} sees a second yellow,`, `and that's red!`), join(`Two yellows for ${p}.`, `${c.team} are a player down.`)]
      : [join(`Second yellow!`, `${c.team} are a player down.`), `A second booking, and ${c.team} lose a player!`];
  },
  red: c => {
    const p = c.player;
    return p ? [join(`Red card!`, `${p} is sent off!`), `Straight red for ${p}!`, join(`${p} is off!`, `${c.team} are a player down.`)] : [join(`Red card!`, `${c.team} are a player down.`), `A red card for ${c.team}!`];
  },
  sub: c => {
    if (c.on && c.off) return [join(`Change for ${c.team}.`, `${c.on} on, ${c.off} off.`), `${c.team} make a change, ${c.on} replaces ${c.off}.`, `${c.on} comes on for ${c.off}.`, join(`Substitution, ${c.team}.`, `${c.off} makes way for ${c.on}.`)];
    if (c.on) return [`${c.on} comes on for ${c.team}.`, join(`Change for ${c.team}.`, `On comes ${c.on}.`)];
    return [`A change for ${c.team}.`, `${c.team} make a substitution.`];
  },
  save: c => {
    const p = c.player;
    return p ? [`Great save from ${p}!`, `Denied by ${p}!`, `${p} keeps it out!`, join(`What a stop!`, `${p} again.`)] : [`Great save!`, `What a stop!`, `Denied!`, `Kept out by ${c.team}!`];
  },
  chance: c => {
    const p = c.player;
    return p ? [`Chance for ${p}!`, `${p} goes close!`, `So close from ${p}!`, join(`Just wide!`, `${p} so nearly scores.`)] : [`Chance for ${c.team}!`, `${c.team} go close!`, `Just wide!`, `So close for ${c.team}!`];
  },
  woodwork: c => {
    const p = c.player;
    return [
      join(`Off the woodwork!`, p ? `So close from ${p}.` : `So close for ${c.team}.`),
      p ? `${p} rattles the woodwork!` : `${c.team} hit the frame of the goal!`,
      join(`It hits the frame!`, `${c.team} so close.`),
      join(`Woodwork!`, `${c.opponent} survive.`),
    ];
  },
  foul: c => (c.player ? [`Foul by ${c.player}.`, `Free kick, after a foul by ${c.player}.`, `The referee blows, ${c.player} the culprit.`] : [`Foul, ${c.team}.`, `The referee blows for a foul.`, `Free kick to ${c.opponent}.`]),
  corner: c => [`Corner to ${c.team}.`, `${c.team} win a corner.`, `It's a corner, ${c.team}.`],
  offside: c => (c.player ? [`Offside, ${c.player}.`, join(`The flag is up.`, `${c.player} offside.`), `${c.player} is caught offside.`] : [join(`The flag is up.`, `${c.team} offside.`), `Offside against ${c.team}.`]),
  injury: c => (c.player ? [`${c.player} is down, needing treatment.`, `Play stops for an injury to ${c.player}.`, `A knock for ${c.player}.`] : [`A player is down.`, `Play stops for an injury.`]),
  custom: c => (c.note ? [c.note] : []),
  shootoutKick: c => {
    const st = c.level ? `Level at ${c.score} in the shoot-out.` : `${c.leader} lead ${c.score}.`;
    const t = c.taker;
    return c.scored
      ? [join(`Scored!`, st), join(t ? `${t} scores!` : `${c.team} score!`, st), join(t ? `${t} buries it.` : `In it goes.`, st)]
      : [join(`Missed!`, st), join(`Saved!`, t ? `${t} is denied.` : null, st), join(t ? `${t} misses!` : `${c.team} miss!`, st)];
  },
  groupDrawStart: () => [`Welcome to the group draw!`, `It's time for the group draw!`, `The group draw starts now!`],
  knockoutDrawStart: () => [`Time for the knockout draw!`, `The knockout draw is here!`, join(`The knockout draw.`, `Who meets who?`)],
  drawPick: c =>
    c.knockout
      ? [join(`${c.team}…`, `${c.slot}!`), `${c.team} go into ${c.slot}.`, join(`Next out, ${c.team}…`, `${c.slot}.`)]
      : [join(`${c.team}…`, `into ${c.slot}!`), join(`${c.team}!`, `${c.slot}.`), join(`It's ${c.team}…`, `going to ${c.slot}.`), join(`Next out, ${c.team}…`, `${c.slot}!`)],
  fixturesRevealed: c => {
    const first = c.first ? `${c.first.home} against ${c.first.away}` : null;
    const what = c.knockout ? 'knockout ties' : 'fixtures';
    return [
      join(`The ${what} are out!`, c.count ? `${capitalise(c.countWords)} matches to play.` : null),
      join(`Here are the ${what}!`, first ? `${first} gets us started.` : null),
      join(`The ${what} are set.`, first ? `First up, ${first}.` : `Let's go!`),
    ];
  },
  knockoutStart: c => {
    const ties = c.ties.length ? c.ties.map(t => `${t.home} against ${t.away}`).join(', and ') : null;
    return [join(`The knockout stage begins!`, ties ? `${ties}.` : null), join(`Now it's knockout football!`, `The ${c.round} are set.`), join(`Win or go home!`, ties ? `${ties}.` : `The ${c.round} await.`)];
  },
  champions: c => [`${c.team} are the champions!`, join(`Champions!`, `${c.team} win the tournament!`), join(`It's ${c.team}!`, `Champions!`)],
};

/** Delivery speed per moment (1 = normal): goals and the shoot-out a touch brisker. */
export const MATCH_SPEED: Partial<Record<MatchMomentId, number>> = {
  goal: 1.08,
  ownGoal: 1.05,
  penaltyGoal: 1.05,
  shootoutKick: 1.06,
  drawPick: 1.04,
  champions: 1.02,
  fullTime: 1,
  halfTime: 1,
  custom: 1,
};

/** Merge a theme's overrides over the default script (non-function keys ignored). */
export function resolveMatchScript(flavour?: Partial<MatchScript> | null): MatchScript {
  if (!flavour) return defaultMatchScript;
  const merged: MatchScript = { ...defaultMatchScript };
  (Object.keys(defaultMatchScript) as MatchMomentId[]).forEach(k => {
    const fn = flavour[k];
    if (typeof fn === 'function') (merged as unknown as Record<string, unknown>)[k] = fn;
  });
  return merged;
}

/* ------------------------------------------------------------------ variety */

/**
 * Picks a variant per moment, avoiding the variants of that moment picked in the last `window`
 * picks (as many as the list allows) and any whole line said in the last `textWindow` lines.
 * Inject `rng` for deterministic tests.
 */
export class RecentPicker {
  private history = new Map<string, number[]>();
  private texts: string[] = [];
  constructor(
    private rng: () => number = Math.random,
    private window = 3,
    private textWindow = 8,
  ) {}

  pick(moment: string, variants: string[]): string | null {
    const list = variants.map(v => (typeof v === 'string' ? v.trim() : '')).map((v, i) => ({ v, i })).filter(x => x.v);
    if (!list.length) return null;
    const hist = this.history.get(moment) ?? [];
    const recentIdx = new Set(hist.slice(-Math.min(this.window, list.length - 1)));
    const recentText = new Set(this.texts);
    let pool = list.filter(x => !recentIdx.has(x.i) && !recentText.has(x.v));
    if (!pool.length) pool = list.filter(x => !recentIdx.has(x.i));
    if (!pool.length) pool = list;
    const chosen = pool[Math.floor(this.rng() * pool.length) % pool.length];
    this.history.set(moment, [...hist, chosen.i].slice(-8));
    this.texts = [...this.texts, chosen.v].slice(-this.textWindow);
    return chosen.v;
  }

  reset() {
    this.history.clear();
    this.texts = [];
  }
}

/* ------------------------------------------------------------------ lines */

/** A match line ready to speak (the engine's Line shape). */
export interface MatchLine {
  text: string;
  parts: string[];
  moment: MatchMomentId;
  speed: number;
}

/** Build the line for a moment (safe: a throwing override falls back to the default script). */
export function matchLine<K extends MatchMomentId>(script: MatchScript, picker: RecentPicker, moment: K, ctx: MatchMomentCtx[K]): MatchLine | null {
  const run = (s: MatchScript) => {
    const out = (s[moment] as (c: MatchMomentCtx[K]) => string[] | string)(ctx);
    return picker.pick(moment, Array.isArray(out) ? out : [out]);
  };
  let raw: string | null = null;
  try {
    raw = run(script);
  } catch {
    try {
      raw = run(defaultMatchScript);
    } catch {
      raw = null;
    }
  }
  if (!raw) return null;
  const parts = splitParts(raw);
  return parts.length ? { text: parts.join(' '), parts, moment, speed: MATCH_SPEED[moment] ?? 1 } : null;
}
