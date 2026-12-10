import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { FixturesRevealProps } from '@/lib/tournament/format/contract';
import { useSfxState } from '@/lib/sfx';
import { monogram } from '@/features/auction/live/teamIdentity';
import { ShowCrest, rand, useShowInk } from '@/features/auction/rounds/shared';
import { matchPaint } from '@/features/matchday/live/momentFx';
import { setRoundsBusy } from '@/features/auction/rounds/busy';
import { stageClearTimeout, stageNow, stageTimeout } from '@/features/auction/live/stageClock';
import '@/features/auction/rounds/rounds.css';
import './tournament.css';
import './FixturesReveal.css';
import { asTeam, Crest, CrestSlot, type TeamLike, type TeamsById } from './shared';
import { slotShort, slotText } from './model';
import {
  fixturesModel,
  fixturesPlan,
  fxNextEvent,
  fxStateAt,
  myFixtures,
  opponentOf,
  type FixtureBeat,
  type FixtureCard,
  type FixturesModel,
  type FxCardStep,
  type FxState,
} from './FixturesRevealModel';
import { fixturesScore, fixturesSting } from './FixturesRevealScore';
import { renderScoreNote, startFixturesScore, vibrateFixturesCue } from './FixturesRevealSfx';
import { renderScoreWav } from '@/lib/sfx/offlineScore';
import { CLIP, clipState } from '@/features/matchday/live/clip';

const SPARKS = 22;
const STEP_ORDER: FxCardStep[] = ['in', 'lock', 'stamp', 'fly'];
const atLeast = (s: FxCardStep | null, min: FxCardStep) => s !== null && STEP_ORDER.indexOf(s) >= STEP_ORDER.indexOf(min);

/** Columns of the group board at once (a long league slides its window along). */
const MAX_COLS = 4;

/**
 * The fixtures reveal, shared design (TournamentVisuals.FixturesReveal), a TV "fixtures release" in
 * the family of the draw reveal and the pack opening:
 *
 *   intro    "FIXTURES" slams in over an outlined marquee; the empty schedule draws in below.
 *   title    each round's title ("Round 1"; knockout: "Semi-finals") slams onto the hero stage.
 *   card     per fixture: the home side sweeps in from the left and the away side from the right in
 *            their colours, they lock together on the VS (flash, sparks, shake, SFX), the kick-off
 *            time and pitch are stamped under it, then the card whips into its slot on the board.
 *   outro    the full schedule settles (knockout: the bracket's lines drawn); a captain's phone
 *            shows "your first match"; then the groups board / bracket underneath.
 *
 * Driven by the clock from `startedAt` (fxStateAt): a screen opened mid-way starts at that beat.
 * Scored: the plan is tempo-locked (128 BPM) and the music (FixturesRevealScore) is written from the
 * same plan, so every title slams on a downbeat and every lock hits on a beat; a late screen joins
 * the music at the next bar. Reduced motion: one short sting.
 * Theme ink and fonts (rd-show family: --rd-dark / --rd-light, --accent, --font-*). Phone: one
 * round column at a time, the captain's own fixtures glow and vibrate. Reduced motion: the whole
 * schedule at once, held, then the board.
 */
export const FixturesReveal: React.FC<FixturesRevealProps> = props => {
  const { variant, kind, startedAt, matches, groups, format, teamsById, myTeamId = null, reducedMotion: reduced } = props;
  const model = useMemo(() => fixturesModel(kind, matches, groups, format), [kind, matches, groups, format]);
  const plan = useMemo(() => fixturesPlan(model, reduced), [model, reduced]);
  const startRef = useRef(startedAt);
  startRef.current = startedAt;
  const doneRef = useRef(props.onDone);
  doneRef.current = props.onDone;
  const elapsed = () => Math.max(0, stageNow() - startRef.current);
  const [t, setT] = useState(elapsed);
  const mountT = useRef(t);
  const key = `${kind}@${startedAt}`;
  const over = t >= plan.end || model.cards.length === 0;
  // Already over when this screen arrived: nothing to show. Over while watching: the last frame
  // stays until the parent removes it (its exit fades to the board underneath).
  const missed = mountT.current >= plan.end || model.cards.length === 0;
  // installs the first-gesture unlock (the score joins at the next bar once sound can play)
  useSfxState();
  const { dark, light } = useShowInk();

  // The clock: re-render at each beat boundary only.
  useEffect(() => {
    if (over) {
      doneRef.current?.();
      return;
    }
    const next = fxNextEvent(plan, t) ?? plan.end;
    const h = stageTimeout(() => setT(Math.max(next, elapsed())), Math.max(0, next - t));
    return () => stageClearTimeout(h);
  }, [t, plan, over]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (over) return;
    const busy = `fx:${key}`;
    setRoundsBusy(busy, true);
    return () => setRoundsBusy(busy, false);
  }, [key, over]);

  const at = fxStateAt(plan, t);
  const s: FxState = at.phase === 'done' ? { ...at, phase: 'outro' } : at;
  const mine = useMemo(() => myFixtures(model, myTeamId), [model, myTeamId]);
  const mineIds = useMemo(() => new Set(mine.map(c => c.id)), [mine]);
  const card = s.card ? (model.cards.find(c => c.id === s.card!.id) ?? null) : null;

  // The score: scheduled ahead on the audio clock from the same plan (one playback per reveal).
  const score = useMemo(() => (reduced ? fixturesSting(kind) : fixturesScore(model, plan, mineIds)), [reduced, kind, model, plan, mineIds]);
  useEffect(() => {
    if (missed || !score) return;
    if (CLIP) {
      // The recorder (clip.ts) cannot hear the page: the same score, rendered to a WAV for it.
      clipState({ audioPending: true });
      void renderScoreWav(score, renderScoreNote)
        .then(wav => clipState({ audio: wav ? { wav, at: 0 } : null, audioPending: false }))
        .catch(() => clipState({ audio: null, audioPending: false }));
      return;
    }
    const release = startFixturesScore(`${key}:${reduced ? 'sting' : 'score'}`, score, elapsed, reduced ? 1200 : undefined);
    // skipped: a quick fade; at the end: the tail rings under the exit
    return () => release(elapsed() >= plan.outro ? 0.5 : 0.06);
  }, [key, score, missed]); // eslint-disable-line react-hooks/exhaustive-deps

  // Haptics on the beats the screen shows (claimed once per key), strong for the captain's own.
  const cueKey = s.phase === 'card' ? `${s.card!.id}:${s.step}` : `${s.phase}:${s.beat}`;
  useEffect(() => {
    if (over || variant !== 'phone') return;
    if (s.phase === 'intro' && t < plan.beatMs) {
      // the intro's impact is on its second beat
      const h = stageTimeout(() => vibrateFixturesCue('intro', key, false), Math.max(0, plan.beatMs - elapsed()));
      return () => stageClearTimeout(h);
    }
    if (s.phase === 'title') vibrateFixturesCue('title', `${key}:${s.beat}`, false);
    else if (s.phase === 'outro' && !reduced) vibrateFixturesCue('outro', key, mine.length > 0);
    else if (s.phase === 'card' && card) {
      const isMine = mineIds.has(card.id);
      if (s.step === 'lock') vibrateFixturesCue(card.final ? 'final' : 'lock', `${key}:${card.id}`, isMine);
      else if (s.step === 'stamp') vibrateFixturesCue('stamp', `${key}:${card.id}`, isMine);
    }
  }, [cueKey, over]); // eslint-disable-line react-hooks/exhaustive-deps

  if (missed) return null;

  // The teams' own colours run through the reveal (the intro bands, the glow behind it), most
  // vivid first, so it is never a grey show.
  const palette = revealPalette(model.cards, teamsById, dark);
  const style = {
    '--rd-dark': dark,
    '--rd-light': light,
    '--fx-cols': Math.min(MAX_COLS, Math.max(1, model.beats.length)),
    '--fx-c1': palette[0],
    '--fx-c2': palette[1],
    '--fx-c3': palette[2],
    '--fx-c4': palette[3],
  } as React.CSSProperties;
  const beat = s.beat >= 0 ? model.beats[s.beat] : null;
  const nCards = model.cards.length;
  const title = kind === 'group' ? (format.type === 'league' ? 'League fixtures' : 'Group stage fixtures') : 'Knockout fixtures';

  return (
    <motion.div
      className="rd-show fx-root"
      style={style}
      data-variant={variant}
      data-kind={kind}
      data-phase={s.phase}
      data-reduced={reduced ? '' : undefined}
      data-fixtures-reveal=""
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.45 } }}
      transition={{ duration: 0.35 }}
      role="dialog"
      aria-label={`${title}: ${model.summary}`}
      aria-live="polite"
    >
      <div className="rd-layer rd-vignette" />
      <div className="rd-layer fx-pitch" aria-hidden />
      <div className="rd-layer fx-rays" aria-hidden />

      <header className="po-head fx-head">
        <span className="rd-tag rd-display">Fixtures</span>
        <span className="po-label rd-display fx-head-title">{s.phase === 'intro' ? title : s.phase === 'outro' ? 'The schedule' : (beat?.title ?? title)}</span>
        <span className="fx-head-count rd-label" aria-hidden>
          <b>{Math.min(nCards, s.landed + (s.phase === 'card' ? 1 : 0))}</b> / {nCards}
        </span>
        <Pips model={model} state={s} />
      </header>

      <div className="fx-hero">
        <AnimatePresence>
          {s.phase === 'intro' && <Intro key="intro" model={model} title={title} instant={mountT.current > 200} />}
          {s.phase === 'title' && beat && <BeatTitle key={`title-${s.beat}`} beat={beat} kind={kind} last={s.beat === model.beats.length - 1} />}
        </AnimatePresence>
        {card && s.card && (
          <Lockup
            key={`${key}:${card.id}`}
            card={card}
            step={s.step}
            teamsById={teamsById}
            mine={mineIds.has(card.id)}
            variant={variant}
            dark={dark}
            instant={mountT.current > s.card.in + 60}
            flyMs={Math.max(120, s.card.landed - s.card.fly)}
            inMs={Math.max(120, s.card.lock - s.card.in)}
          />
        )}
        {s.phase === 'outro' && <Outro model={model} mine={mine} myTeamId={myTeamId} teamsById={teamsById} variant={variant} />}
      </div>

      {kind === 'group' ? (
        <GroupBoard model={model} state={s} t={t} plan={plan.beats} teamsById={teamsById} mineIds={mineIds} variant={variant} mountT={mountT.current} />
      ) : (
        <KnockoutBoard model={model} state={s} t={t} plan={plan.beats} teamsById={teamsById} mineIds={mineIds} variant={variant} mountT={mountT.current} />
      )}
    </motion.div>
  );
};

/* ------------------------------------------------------------------ header pips */

const Pips: React.FC<{ model: FixturesModel; state: FxState }> = ({ model, state }) => (
  <span className="fx-pips" aria-hidden>
    {model.beats.map((b, i) => (
      <i key={b.key} data-on={i < state.beat || state.phase === 'outro' ? 'done' : i === state.beat ? 'now' : undefined} />
    ))}
  </span>
);

/* ------------------------------------------------------------------ intro */

const Intro: React.FC<{ model: FixturesModel; title: string; instant: boolean }> = ({ model, title, instant }) => {
  const word = model.kind === 'group' ? 'Fixtures' : 'Knockout';
  return (
    <motion.div className="fx-intro" data-instant={instant ? '' : undefined} exit={{ opacity: 0, scale: 0.92, transition: { duration: 0.3 } }}>
      <div className="fx-marquee rd-display" aria-hidden>
        {[0, 1, 2].map(r => (
          <div key={r} data-row={r}>
            {Array.from({ length: 8 }, (_, i) => (
              <span key={i}>{word} ·</span>
            ))}
          </div>
        ))}
      </div>
      <div className="fx-bands" aria-hidden>
        <i />
        <i />
        <i />
      </div>
      <div className="fx-intro-core">
        <span className="fx-intro-kicker rd-label">{model.kind === 'group' ? 'The draw is done' : 'The road to the final'}</span>
        <h2 className="fx-intro-title rd-display">{model.kind === 'group' ? 'The fixtures' : 'Knockout fixtures'}</h2>
        <div className="fx-intro-shock" aria-hidden />
        <p className="fx-intro-sub rd-label">
          {title} · {model.summary}
          {model.from ? ` · from ${model.from}` : ''}
        </p>
      </div>
    </motion.div>
  );
};

/* ------------------------------------------------------------------ beat title */

const BeatTitle: React.FC<{ beat: FixtureBeat; kind: 'group' | 'knockout'; last: boolean }> = ({ beat, kind, last }) => {
  const final = kind === 'knockout' && beat.key === 'F';
  return (
    <motion.div
      className="fx-title"
      data-final={final ? '' : undefined}
      initial={{ opacity: 0, scale: 1.9, skewX: -12 }}
      animate={{ opacity: 1, scale: 1, skewX: 0 }}
      exit={{ opacity: 0, y: '-12vh', scale: 0.6, transition: { duration: 0.22, ease: [0.5, 0, 0.9, 0.5] } }}
      transition={{ type: 'spring', stiffness: 520, damping: 24 }}
    >
      <span className="fx-title-kicker rd-label">{kind === 'group' ? (last ? 'Last round' : 'Up next') : final ? 'One match for the trophy' : 'Knockout'}</span>
      <span className="fx-title-main rd-display">{beat.title}</span>
      {beat.sub && (
        <span className="fx-title-sub rd-label">
          {beat.cards.length} match{beat.cards.length === 1 ? '' : 'es'} · {beat.sub}
        </span>
      )}
      <i className="fx-title-wipe" aria-hidden />
    </motion.div>
  );
};

/* ------------------------------------------------------------------ the lockup (one fixture) */

interface Fly {
  x: number;
  y: number;
  scale: number;
}

const Lockup: React.FC<{
  card: FixtureCard;
  step: FxCardStep | null;
  teamsById: TeamsById;
  mine: boolean;
  variant: 'stage' | 'phone';
  dark: string;
  instant: boolean;
  flyMs: number;
  /** The sweep in lasts until the lock (on the beat). */
  inMs: number;
}> = ({ card, step, teamsById, mine, variant, dark, instant, flyMs, inMs }) => {
  const ref = useRef<HTMLDivElement>(null);
  const [fly, setFly] = useState<Fly | null>(null);
  const locked = atLeast(step, 'lock');
  const stamped = atLeast(step, 'stamp');
  const flying = step === 'fly';

  // The whip into its slot on the board (measured: the board lays out per screen).
  useLayoutEffect(() => {
    if (!flying) return;
    const slot = document.querySelector<HTMLElement>(`[data-fx-slot="${CSS.escape(card.id)}"]`);
    const me = ref.current;
    if (!slot || !me) {
      setFly({ x: 0, y: 0, scale: 0.2 });
      return;
    }
    const a = slot.getBoundingClientRect();
    const b = me.getBoundingClientRect();
    const scale = Math.max(0.05, Math.min(a.width / Math.max(1, b.width), (a.height * 1.6) / Math.max(1, b.height)));
    setFly({ x: a.left + a.width / 2 - (b.left + b.width / 2), y: a.top + a.height / 2 - (b.top + b.height / 2), scale });
  }, [flying, card.id]);

  const sides = (['home', 'away'] as const).map(side => {
    const id = side === 'home' ? card.home : card.away;
    const team = id ? teamsById[id] : undefined;
    const source = side === 'home' ? card.homeSource : card.awaySource;
    return { side, team, source };
  });

  return (
    <motion.div
      ref={ref}
      className="fx-lock"
      data-step={step ?? undefined}
      data-instant={instant ? '' : undefined}
      data-mine={mine ? '' : undefined}
      data-final={card.final ? '' : undefined}
      data-variant={variant}
      style={{ '--fx-in': `${Math.round(inMs * 0.94)}ms`, '--fx-h': sideColour(sides[0].team, dark), '--fx-a': sideColour(sides[1].team, dark) } as React.CSSProperties}
      initial={false}
      animate={fly ? { x: fly.x, y: fly.y, scale: fly.scale, opacity: 0.2 } : { x: 0, y: 0, scale: 1, opacity: 1 }}
      transition={fly ? { duration: flyMs / 1000, ease: [0.6, 0, 0.3, 1] } : { duration: 0 }}
    >
      <div className="fx-lock-shake">
        {sides.map(({ side, team, source }) => (
          <Side key={side} side={side} team={team} source={source} dark={dark} />
        ))}
        <div className="fx-label rd-label">{card.label}</div>
        {locked && (
          <>
            <div className="fx-vs rd-display" aria-hidden>
              v
            </div>
            {!instant && <div className="fx-shock" aria-hidden />}
            {!instant && <Sparks />}
            {!instant && <div className="rd-flash fx-flash" />}
          </>
        )}
        {stamped && (
          <div className="fx-stamp rd-display">
            <span>{card.time ?? 'TBC'}</span>
            {card.venue && (
              <>
                <i aria-hidden>·</i>
                <span>{card.venue}</span>
              </>
            )}
          </div>
        )}
        {mine && locked && <div className="fx-mine rd-display">Your match</div>}
      </div>
    </motion.div>
  );
};

const Side: React.FC<{ side: 'home' | 'away'; team: TeamLike | undefined; source: string | null; dark: string }> = ({ side, team, source, dark }) => {
  if (!team) {
    return (
      <div className="fx-side" data-side={side} data-ph="">
        <div className="fx-side-crest fx-ph-crest rd-display" aria-hidden>
          ?
        </div>
        <div className="fx-side-name rd-display">{slotText(source)}</div>
        {source && <div className="fx-side-sub rd-label">{slotShort(source)}</div>}
      </div>
    );
  }
  const t = asTeam(team);
  const paint = matchPaint(t, dark);
  return (
    <div className="fx-side" data-side={side} style={{ '--fx-fill': paint.fill, '--fx-second': paint.second, '--fx-ink': paint.ink } as React.CSSProperties}>
      <div className="fx-side-crest">
        <ShowCrest team={t} paint={paint} className="fx-crest rd-display" monogram={monogram(team.name)} />
      </div>
      <div className="fx-side-name rd-display">{team.name}</div>
    </div>
  );
};

const Sparks: React.FC = () => (
  <div className="rd-sparks fx-sparks" data-mode="out" aria-hidden>
    {Array.from({ length: SPARKS }, (_, i) => {
      const r1 = rand(i, 12);
      const r2 = rand(i, 13);
      const style = {
        '--a': `${(i / SPARKS) * 360 + r1 * 14}deg`,
        '--r': `${18 + r2 * 26}vmin`,
        '--s': `${4 + Math.round(r1 * 6)}px`,
        '--d': `${0.55 + r2 * 0.5}s`,
        '--delay': `${r2 * 0.04}s`,
        '--c': i % 3 === 0 ? '#ffffff' : undefined,
      } as React.CSSProperties;
      return <i className="rd-spark" key={i} style={style} />;
    })}
  </div>
);

/* ------------------------------------------------------------------ board rows */

const TeamBit: React.FC<{ id: string | null; source: string | null; teamsById: TeamsById; side: 'home' | 'away'; size: number }> = ({ id, source, teamsById, side, size }) => {
  const team = id ? teamsById[id] : undefined;
  return (
    <span className="fx-row-team" data-side={side}>
      {team ? <CrestSlot team={team} size={size} className="fx-row-crest" /> : <span className="fx-row-ph" style={{ width: size, height: size, margin: `0 ${Math.round(size * 0.3)}px` }} aria-hidden />}
      <span className="fx-row-name" data-ph={team ? undefined : ''}>
        {team ? team.name : slotText(source)}
      </span>
    </span>
  );
};

/** A fixture on the board: kick-off and pitch, then the two teams side by side (`line`) or one above
 *  the other (`stack`: narrow round columns and phones, so names are never cut short). */
const Row: React.FC<{ card: FixtureCard; teamsById: TeamsById; size: number; layout: 'line' | 'stack' }> = ({ card, teamsById, size, layout }) => (
  <>
    <span className="fx-row-when">
      <b className="rd-display">{card.time ?? 'TBC'}</b>
      {card.venue && <small className="rd-label">{card.venue}</small>}
    </span>
    {layout === 'stack' ? (
      <span className="fx-row-pair">
        <TeamBit id={card.home} source={card.homeSource} teamsById={teamsById} side="away" size={size} />
        <TeamBit id={card.away} source={card.awaySource} teamsById={teamsById} side="away" size={size} />
      </span>
    ) : (
      <>
        <TeamBit id={card.home} source={card.homeSource} teamsById={teamsById} side="home" size={size} />
        <span className="fx-row-v rd-label">v</span>
        <TeamBit id={card.away} source={card.awaySource} teamsById={teamsById} side="away" size={size} />
      </>
    )}
  </>
);

interface BoardProps {
  model: FixturesModel;
  state: FxState;
  t: number;
  plan: { cards: { id: string; landed: number; index: number }[] }[];
  teamsById: TeamsById;
  mineIds: ReadonlySet<string>;
  variant: 'stage' | 'phone';
  mountT: number;
}

/** A card's slot: empty frame (with its kick-off) until it lands, then the fixture with a pop. */
const Slot: React.FC<{ card: FixtureCard; landedAt: number; index: number } & Omit<BoardProps, 'plan'>> = ({
  model,
  card,
  landedAt,
  index,
  state,
  t,
  teamsById,
  mineIds,
  variant,
  mountT,
}) => {
  const filled = state.phase === 'outro' || t >= landedAt;
  const fresh = filled && state.phase !== 'outro' && landedAt >= mountT - 60 && t - landedAt < 900;
  const next = !filled && state.card?.id === card.id;
  const layout = variant === 'phone' || model.kind === 'group' ? 'stack' : 'line';
  const crest = variant === 'phone' ? (state.phase === 'outro' ? 16 : 20) : layout === 'stack' ? (state.phase === 'outro' ? 34 : 26) : 32;
  return (
    <li
      className="fx-slot"
      data-layout={layout}
      data-fx-slot={card.id}
      data-filled={filled ? '' : undefined}
      data-fresh={fresh ? '' : undefined}
      data-next={next ? '' : undefined}
      data-mine={filled && mineIds.has(card.id) ? '' : undefined}
      data-final={card.final ? '' : undefined}
      style={{ '--i': index } as React.CSSProperties}
    >
      {filled ? (
        <Row card={card} teamsById={teamsById} size={crest} layout={layout} />
      ) : (
        <span className="fx-slot-ghost rd-label">
          <b>{card.time ?? '··:··'}</b>
          <span>{card.label}</span>
        </span>
      )}
    </li>
  );
};

const landedOf = (plan: BoardProps['plan']) => {
  const m = new Map<string, { landed: number; index: number }>();
  plan.forEach(b => b.cards.forEach(c => m.set(c.id, c)));
  return m;
};

/** Group stage: a column per round filling up (phone: the current round; outro: all). */
const GroupBoard: React.FC<BoardProps> = props => {
  const { model, state, plan, variant } = props;
  const at = landedOf(plan);
  const outro = state.phase === 'outro';
  const n = model.beats.length;
  const cur = Math.max(0, state.beat);
  let shown = model.beats.map((b, i) => ({ b, i }));
  if (!outro) {
    if (variant === 'phone') shown = shown.filter(x => x.i === cur);
    else if (n > MAX_COLS) {
      const from = Math.max(0, Math.min(cur - 1, n - MAX_COLS));
      shown = shown.slice(from, from + MAX_COLS);
    }
  }
  return (
    <div className="fx-board" data-board="group" data-n={shown.length} style={{ '--fx-cols': shown.length } as React.CSSProperties}>
      {shown.map(({ b, i }) => (
        <section className="fx-col" key={b.key} data-now={!outro && i === state.beat ? '' : undefined} data-future={!outro && i > state.beat ? '' : undefined}>
          <header className="fx-col-h">
            <b className="rd-display">{b.title}</b>
            {b.sub && <span className="rd-label">{b.sub}</span>}
          </header>
          <ol>
            {b.cards.map(c => (
              <Slot key={c.id} card={c} landedAt={at.get(c.id)?.landed ?? 0} index={at.get(c.id)?.index ?? 0} {...props} />
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
};

/** Knockout: the bracket (rounds as columns, the losers' final under the final); lines draw in as rounds fill. */
const KnockoutBoard: React.FC<BoardProps> = props => {
  const { model, state, t, plan } = props;
  const at = landedOf(plan);
  const byId = new Map(model.cards.map(c => [c.id, c]));
  const outro = state.phase === 'outro';
  const roundIn = (ids: string[]) => outro || (ids.length > 0 && ids.every(id => t >= (at.get(id)?.landed ?? Infinity)));
  const slot = (id: string) => {
    const c = byId.get(id);
    return c ? <Slot key={id} card={c} landedAt={at.get(id)?.landed ?? 0} index={at.get(id)?.index ?? 0} {...props} /> : null;
  };
  const rounds = model.rounds.filter(r => r.ids.length);
  return (
    <div className="fx-board" data-board="knockout" style={{ '--fx-rounds': rounds.length } as React.CSSProperties}>
      {rounds.map((r, ri) => {
        const last = ri === rounds.length - 1;
        const pairs: string[][] = [];
        for (let i = 0; i < r.ids.length; i += 2) pairs.push(r.ids.slice(i, i + 2));
        return (
          <section className="fx-br-col" key={r.key} data-final={last ? '' : undefined}>
            <header className="fx-col-h">
              <b className="rd-display">{r.label}</b>
            </header>
            <div className="fx-br-list">
              {last ? (
                <div className="fx-br-final">
                  <ol className="fx-br-pair" data-single="">
                    {r.ids.map(slot)}
                  </ol>
                  {model.thirdId && (
                    <div className="fx-br-third">
                      <span className="rd-label">Losers&apos; final</span>
                      <ol>{slot(model.thirdId)}</ol>
                    </div>
                  )}
                </div>
              ) : (
                pairs.map((p, pi) => (
                  <ol className="fx-br-pair" key={pi} data-single={p.length === 1 ? '' : undefined} data-drawn={roundIn(p) ? '' : undefined}>
                    {p.map(slot)}
                  </ol>
                ))
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
};

/* ------------------------------------------------------------------ outro */

const Outro: React.FC<{ model: FixturesModel; mine: FixtureCard[]; myTeamId: string | null; teamsById: TeamsById; variant: 'stage' | 'phone' }> = ({
  model,
  mine,
  myTeamId,
  teamsById,
  variant,
}) => {
  const first = mine[0];
  const opp = first && myTeamId ? opponentOf(first, myTeamId) : null;
  const oppTeam = opp ? teamsById[opp] : undefined;
  const oppSource = first && myTeamId ? (first.home === myTeamId ? first.awaySource : first.homeSource) : null;
  return (
    <motion.div
      className="fx-outro"
      initial={{ opacity: 0, y: '4vh' }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ type: 'spring', stiffness: 260, damping: 26 }}
    >
      {first && myTeamId ? (
        <div className="fx-first" data-variant={variant}>
          <span className="fx-first-k rd-label">
            Your first {model.kind === 'knockout' ? first.label.toLowerCase() : 'match'}
            {mine.length > 1 ? ` · ${mine.length} matches` : ''}
          </span>
          <span className="fx-first-when rd-display">
            {first.time ?? 'TBC'}
            {first.venue ? <i> · {first.venue}</i> : null}
          </span>
          <span className="fx-first-v">
            <span className="rd-label">v</span>
            {oppTeam ? <Crest team={oppTeam} size={variant === 'phone' ? 30 : 44} /> : null}
            <b className="rd-display">{oppTeam ? oppTeam.name : slotText(oppSource)}</b>
          </span>
        </div>
      ) : (
        <>
          <span className="fx-outro-k rd-label">{model.summary}</span>
          <h2 className="fx-outro-title rd-display">{model.kind === 'group' ? 'The fixtures are out' : 'The road to the final'}</h2>
          {model.from && <span className="fx-outro-sub rd-label">First kick-off {model.from}</span>}
        </>
      )}
    </motion.div>
  );
};

/** A side's lead colour on the lock card (the flash and the "v" ring), or the theme accent. */
const sideColour = (team: Parameters<typeof asTeam>[0] | undefined, dark: string): string => (team ? matchPaint(asTeam(team), dark).fill : 'var(--accent)');

/** Up to four distinct team colours of the reveal's fixtures, in card order (accent fills the rest). Pure. */
export function revealPalette(cards: readonly { home: string | null; away: string | null }[], teamsById: TeamsById, dark: string): string[] {
  const out: string[] = [];
  for (const c of cards) {
    for (const id of [c.home, c.away]) {
      const t = id ? teamsById[id] : undefined;
      if (!t) continue;
      const f = matchPaint(asTeam(t), dark).fill;
      if (!out.includes(f)) out.push(f);
      if (out.length === 4) return out;
    }
  }
  while (out.length < 4) out.push('var(--accent)');
  return out;
}
