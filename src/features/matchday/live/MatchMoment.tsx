import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import type { LiveMatch, LiveStatus, MatchEventRecord } from '@/lib/matchday/contract';
import { useSfxState } from '@/lib/sfx';
import { useTheme } from '@/theme/ThemeProvider';
import { monogram } from '@/features/auction/live/teamIdentity';
import { ShowCrest, rand, useShowInk, type TeamPaint } from '@/features/auction/rounds/shared';
import { setRoundsBusy } from '@/features/auction/rounds/busy';
import { stageClearTimeout, stageTimeout } from '@/features/auction/live/stageClock';
import { asTeam, Crest, type TeamLike, type TeamsById } from '@/features/tournament/live/visuals/shared';
import '@/features/auction/rounds/rounds.css';
import './live.css';
import { eventMinuteLabel, readClock } from './clock';
import { kickoffTitle, momentPlan, scoreAfter, scorerTally, scorersOf, sortedEvents, stageLabel, type MomentKind, type PlayersById } from './model';
import { EventIcon, PlayerFace } from './parts';
import { playMoment } from './sfx';
import { Confetti, Echoes, Glint, PitchLines, Shockwave, Stinger, matchPaint } from './momentFx';
import './moments.css';
import './home-colours.css';
import { lineupRevealCues, momentCues, upNextCues } from './cues';
import { REVEAL_HOLD_MS, revealPlan } from '../lineup/reveal';
import { matchStats } from '../lineup/stats';
import { upNextLineup } from './upNext';
import type { UpNextLineup } from './upNext';
import { MatchPitch } from '../lineup/MatchPitch';
import { CLIP, clipState, siteUrl } from './clip';
import { time12 } from '@/lib/clock12';

/** One moment waiting to play (an event, or a status change that came without its event). */
export interface MomentItem {
  key: string;
  kind: MomentKind;
  match: LiveMatch;
  event: MatchEventRecord | null;
  status: LiveStatus | null;
  /** A bigger moment arrived: leave now. */
  cut?: boolean;
}

export interface MatchMomentProps {
  variant: 'stage' | 'phone';
  item: MomentItem;
  teamsById: TeamsById;
  players: PlayersById;
  myTeamId?: string | null;
  reducedMotion: boolean;
  /** 2+ matches on: name the match on every moment. */
  multi: boolean;
  onDone: () => void;
}

type Phase = 'in' | 'hit' | 'out';

const SPARKS = 30;

const Sparks: React.FC<{ color?: string }> = ({ color }) => (
  <div className="rd-sparks" data-mode="out" aria-hidden>
    {Array.from({ length: SPARKS }, (_, i) => (
      <i
        key={i}
        className="rd-spark"
        style={
          {
            '--a': `${(i / SPARKS) * 360 + rand(i, 1) * 10}deg`,
            '--r': `${30 + rand(i, 2) * 34}vmax`,
            '--d': `${0.9 + rand(i, 3) * 0.7}s`,
            '--s': `${4 + rand(i, 4) * 8}px`,
            '--delay': `${rand(i, 5) * 0.12}s`,
            ...(color && i % 3 === 0 ? { '--c': color } : {}),
          } as React.CSSProperties
        }
      />
    ))}
  </div>
);

/** "Neon Strikers v Blue Thunder" (multi pitch: which match this is). */
const matchName = (m: LiveMatch, teams: TeamsById) => `${(m.home_team_id && teams[m.home_team_id]?.name) || 'Home'} v ${(m.away_team_id && teams[m.away_team_id]?.name) || 'Away'}`;

const teamOf = (teams: TeamsById, id: string | null | undefined): TeamLike | null => (id ? teams[id] ?? null : null);

const Big: React.FC<{ text: string; phase: Phase; reduced: boolean; className?: string; children?: React.ReactNode }> = ({ text, phase, reduced, className = '', children }) => (
  <h2 className={`lm-big rd-display ${className}`} aria-label={text}>
    {children}
    {[...text].map((ch, i) =>
      reduced ? (
        <span key={i}>{ch === ' ' ? ' ' : ch}</span>
      ) : (
        <motion.span
          key={i}
          initial={{ scale: 3.2, opacity: 0, y: '-0.2em' }}
          animate={phase === 'in' ? { scale: 3.2, opacity: 0, y: '-0.2em' } : { scale: 1, opacity: 1, y: 0 }}
          transition={{ type: 'spring', stiffness: 520, damping: 22, delay: i * 0.035 }}
        >
          {ch === ' ' ? ' ' : ch}
        </motion.span>
      ),
    )}
  </h2>
);

/** Score line with both crests; `slam` side lands big after the hit. */
const ScoreLine: React.FC<{ m: LiveMatch; teams: TeamsById; home: number; away: number; slam?: 'home' | 'away' | null; phase: Phase; reduced: boolean; crest: number; win?: string | null }> = ({
  m,
  teams,
  home,
  away,
  slam,
  phase,
  reduced,
  crest,
  win,
}) => {
  const h = teamOf(teams, m.home_team_id);
  const a = teamOf(teams, m.away_team_id);
  // The scoring side's number flips over from the old score to the new one.
  const num = (side: 'home' | 'away', v: number) =>
    slam === side && !reduced && phase !== 'in' ? (
      <span className="lm-flip" style={{ '--delay': '0.35s' } as React.CSSProperties}>
        <b className="lm-flip-old">{Math.max(0, v - 1)}</b>
        <b className="lm-flip-new">{v}</b>
      </span>
    ) : (
      <b>{v}</b>
    );
  return (
    <div className="lm-sl">
      <span className="lm-sl-team" data-side="home" data-win={win && win === m.home_team_id ? '' : undefined}>
        <span className="lm-sl-name rd-display">{h?.name ?? 'Home'}</span>
        {h && <Crest team={h} size={crest} />}
      </span>
      <span className="lm-sl-nums rd-display">
        {num('home', home)}
        <i>–</i>
        {num('away', away)}
      </span>
      <span className="lm-sl-team" data-side="away" data-win={win && win === m.away_team_id ? '' : undefined}>
        {a && <Crest team={a} size={crest} />}
        <span className="lm-sl-name rd-display">{a?.name ?? 'Away'}</span>
      </span>
    </div>
  );
};

/**
 * One live match moment over the board, quality of the sold ceremony: GOAL (the scoring team's
 * colours flood the stage, the scorer, the new score slams in, the crowd roars), own goal, penalty
 * scored / missed, yellow and red cards flipping in, the substitution board, saves / woodwork /
 * chances as a lower third, kick-off / half time / full time (whistle, score summary), the shoot-out
 * kick by kick, and a ticker for notes and small events. SFX and phone haptics (strong for the
 * viewer's team) at the hit. Reduced motion: the result at once. Calls onDone when it has played.
 */
export const MatchMoment: React.FC<MatchMomentProps> = props => {
  const { variant, item, teamsById: teams, players, myTeamId, reducedMotion: reduced, multi } = props;
  const { kind, match: m, event: e } = item;
  const [phase, setPhase] = useState<Phase>(reduced ? 'hit' : 'in');
  /** The second beat (goal: the scorer card; full time: the result) has started. */
  const [second, setSecond] = useState(false);
  /** WhatsApp full-time clip: the final beat, both lineups on one pitch with goals, assists and cards. */
  const ftLineups = !!CLIP && kind === 'full_time';
  const ftReveal = ftLineups ? revealPlan(shownCount(sideLineup(m, 'home', players), players), shownCount(sideLineup(m, 'away', players), players)) : null;
  const ftLineupsMs = ftReveal ? REVEAL_LEAD_MS + ftReveal.end + REVEAL_HOLD_MS : 0;
  const [third, setThird] = useState(false);
  const doneRef = useRef(props.onDone);
  doneRef.current = props.onDone;
  const { on: sound } = useSfxState();
  const { dark, light } = useShowInk();
  const themeId = useTheme().themeId;

  const team = teamOf(teams, e?.team_id);
  const paint: TeamPaint = matchPaint(team ? asTeam(team) : null, dark);
  const mine = !!myTeamId && (m.home_team_id === myTeamId || m.away_team_id === myTeamId);
  const ownSide = !!myTeamId && e?.team_id === myTeamId;

  useEffect(() => {
    const plan = momentPlan(kind, reduced);
    const busy = `lm:${item.key}`;
    setRoundsBusy(busy, true);
    setPhase(reduced ? 'hit' : 'in');
    setSecond(plan.second === 0);
    const timers = [
      plan.impact > 0 ? stageTimeout(() => setPhase('hit'), plan.impact) : null,
      plan.second ? stageTimeout(() => setSecond(true), plan.second) : null,
      ftLineups ? stageTimeout(() => setThird(true), plan.end) : null,
      // A clip holds the moment to its last frame (the board behind may already be further on).
      CLIP ? null : stageTimeout(() => setPhase('out'), Math.max(plan.impact + 200, plan.end - 380)),
      stageTimeout(() => {
        setRoundsBusy(busy, false);
        // A clip keeps its last frame on screen (the recorder stops on 'done').
        if (CLIP) clipState({ state: 'done' });
        else doneRef.current();
      }, ftLineups ? plan.end + ftLineupsMs : plan.end),
    ].filter(Boolean);
    if (CLIP) {
      // The recorder mixes these under its recording (clip.ts); nothing plays out loud here.
      const second = plan.second != null ? (plan.second - plan.impact) / 1000 : undefined;
      const cues = [
        ...momentCues(kind, { theme: themeId, second, scored: e?.data?.scored === true }),
        ...(ftReveal ? lineupRevealCues(ftReveal, (plan.end - plan.impact + REVEAL_LEAD_MS) / 1000) : []),
      ].map(c => ({ ...c, url: siteUrl(c.src) }));
      clipState({ state: 'playing', startedAt: Date.now(), kind, impactMs: plan.impact, secondMs: plan.second, endMs: plan.end, cues });
    } else playMoment(kind, item.key, {
      sound,
      vibrate: variant === 'phone',
      mine: ownSide || (mine && (kind === 'full_time' || kind === 'half_time' || kind === 'kickoff')),
      impactS: plan.impact / 1000,
      secondS: plan.second != null ? plan.second / 1000 : undefined,
      scored: e?.data?.scored === true,
      theme: themeId,
    });
    return () => {
      timers.forEach(x => stageClearTimeout(x as ReturnType<typeof stageTimeout>));
      setRoundsBusy(busy, false);
    };
  }, [item.key, kind, reduced]); // eslint-disable-line react-hooks/exhaustive-deps

  // Cut short: a bigger moment is waiting.
  useEffect(() => {
    if (!item.cut) return;
    setPhase('out');
    const t = window.setTimeout(() => doneRef.current(), 260);
    return () => window.clearTimeout(t);
  }, [item.cut]);

  const style = {
    '--rd-dark': dark,
    '--rd-light': light,
    '--rd-team': paint.fill,
    '--rd-team-2': paint.second,
    '--rd-team-ink': paint.ink,
    '--rd-glow': team ? paint.second : 'var(--accent)',
  } as React.CSSProperties;
  const common = {
    style,
    'data-variant': variant,
    'data-phase': phase,
    'data-kind': kind,
    'data-reduced': reduced ? '' : undefined,
    'data-mine': ownSide ? '' : undefined,
    'data-beat': second ? (kind === 'full_time' ? 'result' : 'scorer') : undefined,
    'data-lineups': third ? '' : undefined,
    'data-match-moment': kind,
    initial: { opacity: 0 },
    animate: { opacity: phase === 'out' ? 0 : 1 },
    exit: { opacity: 0, transition: { duration: 0.2 } },
    transition: { duration: reduced ? 0.2 : 0.28 },
    role: 'status' as const,
    'aria-live': 'polite' as const,
  };
  const label = multi ? <div className="lm-which rd-label">{matchName(m, teams)}</div> : null;
  const minute = e ? eventMinuteLabel(e.minute, e.data, e.period) : (readClock(m.clock).label ?? null);
  const player = e?.player_id ? players[e.player_id] ?? null : null;
  const crestBig = variant === 'phone' ? 'min(34vw, 150px)' : 'min(24vh, 260px)';

  /* ------------------------------------------------------------ goals */
  if (kind === 'goal' || kind === 'own_goal' || kind === 'penalty_goal') {
    const s = e ? scoreAfter(m, e) : { home: m.home_score, away: m.away_score };
    const slam = e?.team_id === m.home_team_id ? 'home' : e?.team_id === m.away_team_id ? 'away' : null;
    const tally = e && kind !== 'own_goal' ? scorerTally(m, e) : 0;
    const assist = e?.assist_player_id ? players[e.assist_player_id]?.name ?? null : null;
    const word = kind === 'own_goal' ? 'Own goal' : 'Goal';
    // An own goal's scorer wears the other side's colours.
    const scorerTeam = kind === 'own_goal' ? teamOf(teams, e?.team_id === m.home_team_id ? m.away_team_id : m.home_team_id) : team;
    const facePaint = kind === 'own_goal' ? matchPaint(scorerTeam ? asTeam(scorerTeam) : null, dark) : paint;
    const fx = !reduced && phase !== 'in';
    const tag = tally >= 3 ? 'Hat-trick!' : tally === 2 ? 'Second of the day' : kind === 'penalty_goal' ? 'Penalty' : kind === 'own_goal' ? 'Own goal' : null;
    return (
      <motion.div className="rd-show lm-show lm-goal" {...common} aria-label={`${word}: ${team?.name ?? ''} ${s.home}–${s.away}`}>
        <div className="rd-layer rd-vignette" />
        <motion.div className="rd-layer lm-flood" initial={false} animate={{ opacity: phase === 'in' ? 0 : 1 }} transition={{ duration: 0.25 }} />
        <div className="rd-layer lm-rays" />
        {!reduced && phase === 'in' && (
          <div className="lm-charge" aria-hidden>
            <i />
            <i />
          </div>
        )}
        {fx && <Stinger dir={slam === 'away' ? 'rtl' : 'ltr'} key="sting" />}
        {fx && <div className="rd-flash" key="flash" />}
        {fx && <Shockwave delay={0.05} at={{ x: '50%', y: '42%' }} />}
        {fx && <Confetti colors={[paint.fill, paint.second, `color-mix(in srgb, ${paint.fill} 55%, ${paint.second})`]} delay={0.15} />}
        <div className="lm-show-in lm-hitbox">
          {label}
          <div className="lm-goal-a">
            <div className="lm-kicker rd-label">
              {minute}
              {ownSide ? ' · Your team!' : ''}
            </div>
            {team && (
              <motion.div className="lm-goal-crest" initial={reduced ? false : { scale: 0.2, rotate: -25, opacity: 0 }} animate={phase === 'in' ? { scale: 0.2, rotate: -25, opacity: 0 } : { scale: 1, rotate: 0, opacity: 1 }} transition={{ type: 'spring', stiffness: 300, damping: 14 }}>
                <ShowCrest team={asTeam(team)} paint={paint} monogram={monogram(team.name)} className="lm-crest-xl" />
              </motion.div>
            )}
            <Big text={word} phase={phase} reduced={reduced} className="lm-goal-word">
              {fx && <Echoes text={word} delay={0.3} />}
            </Big>
          </div>
          <div className="lm-goal-b" aria-hidden={!second}>
            <div className="lm-hero">
              <div className="lm-hero-face">
                <PlayerFace player={player} size={variant === 'phone' ? 150 : 220} fill={facePaint.second} ink={facePaint.fill} className="lm-scorer-face" />
              </div>
              <div className="lm-hero-txt">
                <b className="lm-hero-name rd-display">
                  {player?.name ?? team?.name ?? word}
                  {kind === 'own_goal' && player ? ' (og)' : ''}
                </b>
                <div className="lm-hero-meta rd-label">
                  {tag && <b>{tag}</b>}
                  <span>{minute}</span>
                  {assist && <span>Assist · {assist}</span>}
                </div>
              </div>
            </div>
            <ScoreLine m={m} teams={teams} home={s.home} away={s.away} slam={second ? slam : null} phase={phase} reduced={reduced} crest={variant === 'phone' ? 34 : 64} />
          </div>
        </div>
      </motion.div>
    );
  }

  /* ------------------------------------------------------------ kick-off, half time, full time */
  if (kind === 'kickoff' || kind === 'half_time' || kind === 'full_time') {
    const h = teamOf(teams, m.home_team_id);
    const a = teamOf(teams, m.away_team_id);
    const period = e?.period ?? m.clock?.period ?? null;
    const word = kind === 'kickoff' ? kickoffTitle(item.status === 'live' && !e ? m.clock?.period ?? 1 : period) : kind === 'half_time' ? 'Half time' : 'Full time';
    const s = kind === 'full_time' || !e ? { home: m.home_score, away: m.away_score } : scoreAfter(m, e);
    const scorers = scorersOf(m, players);
    const pens = m.home_pens != null && m.away_pens != null && kind === 'full_time';
    const winner =
      kind !== 'full_time'
        ? null
        : s.home !== s.away
          ? s.home > s.away
            ? m.home_team_id
            : m.away_team_id
          : pens && m.home_pens !== m.away_pens
            ? m.home_pens! > m.away_pens!
              ? m.home_team_id
              : m.away_team_id
            : null;
    const winName = winner ? teams[winner]?.name : null;
    const ph = matchPaint(h ? asTeam(h) : null, dark);
    const pa = matchPaint(a ? asTeam(a) : null, dark);
    const stage = [stageLabel(m.code), m.venue].filter(Boolean).join(' · ');
    const caps = kind === 'kickoff' && (period ?? 1) === 1 ? [m.lineups?.home?.captain_player_id, m.lineups?.away?.captain_player_id].map(id => (id ? players[id]?.name ?? null : null)) : [null, null];
    const fx = !reduced && phase !== 'in';
    const decided = kind === 'full_time' && !!winner;
    const loser = decided ? (winner === m.home_team_id ? m.away_team_id : m.home_team_id) : null;
    const winPaint = winner === m.home_team_id ? ph : pa;
    // Full-time clip lineups: the captains' (else the squad on a 2-2-2-1), the team captains' "C".
    const ftLineupOf = (which: 'home' | 'away') => sideLineup(m, which, players);
    const captainOf = (teamId: string | null) => (teamId ? Object.values(players).find(p => p.team_id === teamId && p.is_captain)?.id ?? null : null);
    const ftTag = (which: 'home' | 'away') => {
      const t = which === 'home' ? h : a;
      const set = !!m.lineups?.[which]?.starters.length;
      return (
        <div className="lm-upnext-team-h" data-side={which} style={{ '--lm-side': (which === 'home' ? ph : pa).fill } as React.CSSProperties}>
          {t && <Crest team={t} size={variant === 'phone' ? 24 : 40} />}
          <b className="rd-display">{t?.name ?? (which === 'home' ? 'Home' : 'Away')}</b>
          <span className="lm-upnext-team-k rd-label">{set ? 'Captain’s lineup' : 'Squad'}</span>
        </div>
      );
    };
    const side = (which: 'home' | 'away') => {
      const t = which === 'home' ? h : a;
      const p = which === 'home' ? ph : pa;
      const id = which === 'home' ? m.home_team_id : m.away_team_id;
      const list = kind !== 'kickoff' ? (which === 'home' ? scorers.home : scorers.away) : [];
      const cap = which === 'home' ? caps[0] : caps[1];
      return (
        <motion.div
          className="lm-fo-team"
          data-win={decided && winner === id ? '' : undefined}
          data-lose={decided && loser === id ? '' : undefined}
          initial={reduced ? false : { x: which === 'home' ? '-45vw' : '45vw', opacity: 0 }}
          animate={{ x: 0, opacity: 1 }}
          transition={{ type: 'spring', stiffness: 210, damping: 19, delay: 0.18 }}
        >
          {t && <ShowCrest team={asTeam(t)} paint={p} monogram={monogram(t.name)} className="lm-crest-l" />}
          <b className="rd-display">{t?.name ?? (which === 'home' ? 'Home' : 'Away')}</b>
          {list.length > 0 && (
            <span className="lm-fo-list">
              {list.map((x, i) => (
                <span key={i} style={{ '--i': i } as React.CSSProperties}>
                  {x}
                </span>
              ))}
            </span>
          )}
          {cap && <span className="lm-fo-scorers rd-label">Captain · {cap}</span>}
          {decided && winner === id && (
            <span className="lm-ribbon rd-display" style={{ background: p.second, color: p.fill }}>
              Winners
            </span>
          )}
        </motion.div>
      );
    };
    return (
      <motion.div
        className="rd-show lm-show lm-whistle"
        {...common}
        style={{ ...style, '--lm-home': ph.fill, '--lm-away': pa.fill, '--lm-home-2': ph.second, '--lm-away-2': pa.second } as React.CSSProperties}
        aria-label={`${word}: ${matchName(m, teams)} ${s.home}–${s.away}`}
      >
        <div className="rd-layer rd-vignette" />
        <div className="lm-split-bg" aria-hidden>
          <i data-side="home" />
          <i data-side="away" />
        </div>
        {!reduced && <PitchLines />}
        {fx && <Shockwave />}
        {fx && <div className="rd-flash" key="flash" />}
        {!reduced && second && decided && <Confetti colors={[winPaint.fill, winPaint.second, `color-mix(in srgb, ${winPaint.fill} 55%, ${winPaint.second})`]} count={80} />}
        <div className="lm-show-in lm-hitbox">
          {stage && <div className="lm-kicker rd-label">{stage}</div>}
          <Big text={word} phase={phase} reduced={reduced} className="lm-whistle-word">
            {fx && <Echoes text={word} delay={0.25} count={2} />}
          </Big>
          <div className="lm-face-off">
            {side('home')}
            <div className="lm-fo-mid rd-display">
              {kind === 'kickoff' && (period ?? 1) === 1 && !(s.home || s.away) ? (
                <span className="lm-fo-v">v</span>
              ) : (
                <span className="lm-fo-score">
                  <motion.b initial={reduced ? false : { y: '-0.6em', opacity: 0 }} animate={phase === 'in' ? { y: '-0.6em', opacity: 0 } : { y: 0, opacity: 1 }} transition={{ type: 'spring', stiffness: 380, damping: 16, delay: 0.1 }}>
                    {s.home}
                  </motion.b>
                  <i>–</i>
                  <motion.b initial={reduced ? false : { y: '-0.6em', opacity: 0 }} animate={phase === 'in' ? { y: '-0.6em', opacity: 0 } : { y: 0, opacity: 1 }} transition={{ type: 'spring', stiffness: 380, damping: 16, delay: 0.22 }}>
                    {s.away}
                  </motion.b>
                </span>
              )}
              {pens && (
                <small className="rd-label">
                  {m.home_pens}–{m.away_pens} on penalties
                </small>
              )}
            </div>
            {side('away')}
          </div>
          {kind === 'full_time' && (
            <motion.div className="lm-result rd-display" initial={reduced ? false : { opacity: 0, y: 20 }} animate={second ? { opacity: 1, y: 0 } : { opacity: 0, y: 20 }} transition={{ duration: 0.45 }}>
              {winName ? `${winName} win` : 'A draw'}
              {mine && winner ? (winner === myTeamId ? ' · Your team!' : '') : ''}
            </motion.div>
          )}
          {label}
        </div>
        {ftLineups && (
          <div className="lm-ft-lineups" aria-hidden={!third}>
            <div className="lm-upnext-strip">
              <span className="lm-upnext-strip-word rd-display">Full time</span>
              <span className="lm-upnext-strip-when rd-label">
                <b className="rd-display">
                  {s.home}–{s.away}
                </b>
                {winName ? `${winName} win` : 'A draw'}
              </span>
            </div>
            <div className="lm-upnext-court">
              {ftTag('away')}
              {third && <MatchPitch
                reveal
                revealLeadMs={REVEAL_LEAD_MS}
                homeTeam={h}
                awayTeam={a}
                home={ftLineupOf('home')}
                away={ftLineupOf('away')}
                players={players}
                homeColor={ph.fill}
                awayColor={pa.fill}
                stats={matchStats(m.events)}
                homeCaptainId={captainOf(m.home_team_id)}
                awayCaptainId={captainOf(m.away_team_id)}
                label="Lineups and who did what"
              />}
              {ftTag('home')}
            </div>
          </div>
        )}
      </motion.div>
    );
  }

  /* ------------------------------------------------------------ cards */
  if (kind === 'yellow' || kind === 'red') {
    const secondYellow = e?.kind === 'second_yellow';
    const word = secondYellow ? 'Second yellow' : kind === 'yellow' ? 'Yellow card' : 'Red card';
    return (
      <motion.div className="lm-ov lm-cardshow" {...common} aria-label={`${word}: ${player?.name ?? team?.name ?? ''}`}>
        <div className="lm-dim" />
        {!reduced && phase !== 'in' && <Stinger key="sting" />}
        {!reduced && phase !== 'in' && <Shockwave delay={0.05} at={{ x: '50%', y: '40%' }} />}
        <div className="lm-ov-in lm-hitbox">
          {label}
          <div className="lm-cardstack" data-second={secondYellow ? '' : undefined}>
            {secondYellow && (
              <motion.i className="lm-bigcard" data-c="yellow" initial={reduced ? false : { rotateY: -110, x: '-30%', opacity: 0 }} animate={{ rotateY: -8, x: '-34%', rotate: -10, opacity: 1 }} transition={{ type: 'spring', stiffness: 200, damping: 14 }} />
            )}
            {/* Held up by the referee: rises from below, turns to face the screen, catches the light. */}
            <motion.i
              className="lm-bigcard"
              data-c={kind === 'yellow' ? 'yellow' : 'red'}
              initial={reduced ? false : { y: '70vh', rotate: -28, rotateY: -60, opacity: 1 }}
              animate={phase === 'in' ? { y: '8vh', rotate: -12, rotateY: -35, opacity: 1 } : { y: 0, rotate: 6, rotateY: 0, opacity: 1 }}
              transition={phase === 'in' ? { duration: 0.42, ease: [0.2, 0.8, 0.3, 1] } : { type: 'spring', stiffness: 300, damping: 14, delay: secondYellow ? 0.25 : 0 }}
            >
              {!reduced && phase !== 'in' && <Glint delay={0.25} />}
            </motion.i>
          </div>
          <motion.div className="lm-card-txt" initial={reduced ? false : { x: 40, opacity: 0 }} animate={phase === 'in' ? { x: 40, opacity: 0 } : { x: 0, opacity: 1 }} transition={{ delay: reduced ? 0 : 0.2 }}>
            <span className="lm-kicker rd-label">
              {minute} · {word}
            </span>
            <span className="lm-card-who">
              <PlayerFace player={player} size={variant === 'phone' ? 44 : 72} fill={paint.fill} ink={paint.ink} />
              <b className="rd-display">{player?.name ?? team?.name ?? word}</b>
            </span>
            {team && (
              <span className="lm-card-team rd-label">
                <Crest team={team} size={variant === 'phone' ? 18 : 28} /> {team.name}
              </span>
            )}
          </motion.div>
        </div>
      </motion.div>
    );
  }

  /* ------------------------------------------------------------ substitution */
  if (kind === 'sub') {
    const on = e?.player_in_id ? players[e.player_in_id] ?? null : null;
    const off = player;
    const row = (dir: 'in' | 'out', p: typeof on) => (
      <motion.div className="lm-sub-row" data-dir={dir} initial={reduced ? false : { x: dir === 'in' ? -60 : 60, opacity: 0 }} animate={phase === 'in' ? undefined : { x: 0, opacity: 1 }} transition={{ delay: dir === 'in' ? 0.05 : 0.25, type: 'spring', stiffness: 240, damping: 20 }}>
        <span className="lm-sub-arrow" aria-label={dir === 'in' ? 'On' : 'Off'}>
          {dir === 'in' ? '▲' : '▼'}
        </span>
        <span className="lm-sub-num">{p?.jersey_number ?? '–'}</span>
        <span className="lm-sub-name rd-display">{p?.name ?? (dir === 'in' ? 'On' : 'Off')}</span>
      </motion.div>
    );
    return (
      <motion.div className="lm-ov lm-subshow" {...common} aria-label={`Substitution ${team?.name ?? ''}: ${on?.name ?? ''} on, ${off?.name ?? ''} off`}>
        <div className="lm-dim" />
        <div className="lm-ov-in">
          {label}
          <motion.div className="lm-subboard" initial={reduced ? false : { y: '40vh', rotateX: 30 }} animate={{ y: 0, rotateX: 0 }} transition={{ type: 'spring', stiffness: 200, damping: 20 }}>
            <div className="lm-subboard-h">
              {team && <Crest team={team} size={variant === 'phone' ? 26 : 40} />}
              <span className="rd-display">Substitution</span>
              <span className="lm-sub-min rd-label">{minute}</span>
            </div>
            {row('in', on)}
            {row('out', off)}
          </motion.div>
        </div>
      </motion.div>
    );
  }

  /* ------------------------------------------------------------ penalty miss, shoot-out */
  if (kind === 'penalty_miss' || kind === 'shootout') {
    const scored = kind === 'shootout' && e?.data?.scored === true;
    const stamp = kind === 'penalty_miss' ? 'Missed' : scored ? 'Scored' : 'Missed';
    const kicks = kind === 'shootout' ? sortedEvents(m).filter(x => x.kind === 'shootout_kick') : [];
    const upto = e ? kicks.slice(0, kicks.findIndex(x => x.id === e.id) + 1) : kicks;
    const rowOf = (teamId: string | null) => upto.filter(x => x.team_id === teamId);
    const slots = Math.max(5, rowOf(m.home_team_id).length, rowOf(m.away_team_id).length);
    const pensNow = { home: rowOf(m.home_team_id).filter(x => x.data?.scored === true).length, away: rowOf(m.away_team_id).filter(x => x.data?.scored === true).length };
    return (
      <motion.div className="lm-ov lm-spot" {...common} data-scored={scored ? '' : undefined} aria-label={`${kind === 'shootout' ? 'Shoot-out' : 'Penalty'}: ${player?.name ?? team?.name ?? ''} ${stamp}`}>
        <div className="lm-dim" />
        <div className="lm-ov-in">
          {label}
          <div className="lm-kicker rd-label">{kind === 'shootout' ? 'Penalty shoot-out' : `${minute} · Penalty`}</div>
          <div className="lm-spot-who">
            {/* A shoot-out kick is often logged without its taker: the team's crest then (bare). */}
            {player || !team ? <PlayerFace player={player} size={variant === 'phone' ? 54 : 96} fill={paint.fill} ink={paint.ink} /> : <Crest team={team} size={variant === 'phone' ? 54 : 96} />}
            <span>
              <b className="rd-display">{player?.name ?? team?.name ?? 'Penalty'}</b>
              {team && player && (
                <span className="lm-card-team rd-label">
                  <Crest team={team} size={variant === 'phone' ? 18 : 26} /> {team.name}
                </span>
              )}
            </span>
          </div>
          <motion.div className="lm-stamp rd-display" data-good={scored ? '' : undefined} initial={reduced ? false : { scale: 2.4, rotate: -14, opacity: 0 }} animate={phase === 'in' ? { scale: 2.4, rotate: -14, opacity: 0 } : { scale: 1, rotate: -6, opacity: 1 }} transition={{ type: 'spring', stiffness: 380, damping: 14 }}>
            {stamp}
          </motion.div>
          {kind === 'shootout' && (
            <div className="lm-so">
              {(['home', 'away'] as const).map(side => {
                const id = side === 'home' ? m.home_team_id : m.away_team_id;
                const t = teamOf(teams, id);
                const row = rowOf(id);
                return (
                  <div className="lm-so-row" key={side}>
                    <span className="lm-so-team">
                      {t && <Crest team={t} size={variant === 'phone' ? 20 : 32} />}
                      <b className="rd-display">{t?.name ?? side}</b>
                    </span>
                    <span className="lm-so-kicks">
                      {Array.from({ length: slots }, (_, i) => {
                        const k = row[i];
                        const fresh = k && e && k.id === e.id;
                        return (
                          <i key={i} className="lm-so-kick" data-state={k ? (k.data?.scored === true ? 'in' : 'out') : 'none'} data-fresh={fresh ? '' : undefined}>
                            {k ? (k.data?.scored === true ? '✓' : '✕') : ''}
                          </i>
                        );
                      })}
                    </span>
                    <b className="lm-so-n rd-display">{side === 'home' ? pensNow.home : pensNow.away}</b>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </motion.div>
    );
  }

  /* ------------------------------------------------------------ save, woodwork, chance: lower third */
  if (kind === 'save' || kind === 'woodwork' || kind === 'chance') {
    const word = kind === 'save' ? 'Great save' : kind === 'woodwork' ? 'Off the woodwork' : 'Chance';
    return (
      <motion.div className="lm-ov lm-third" {...common} aria-label={`${word}: ${player?.name ?? team?.name ?? ''}`}>
        <motion.div className="lm-third-bar" initial={reduced ? false : { x: '-110%' }} animate={phase === 'out' ? { x: '-110%' } : { x: 0 }} transition={{ type: 'spring', stiffness: 220, damping: 24 }}>
          <span className="lm-third-ico">{e && <EventIcon kind={e.kind} />}</span>
          <span className="lm-third-txt">
            <b className="rd-display">{word}</b>
            <span>
              {player?.name ?? team?.name ?? ''}
              {multi ? ` · ${matchName(m, teams)}` : ''}
            </span>
          </span>
          <span className="lm-third-min rd-display">{minute}</span>
          {team && <Crest team={team} size={variant === 'phone' ? 26 : 46} />}
        </motion.div>
      </motion.div>
    );
  }

  /* ------------------------------------------------------------ ticker: notes and small events */
  const title = e?.kind === 'custom' ? 'Note' : e ? ({ foul: 'Foul', corner: 'Corner', offside: 'Offside', injury: 'Injury' } as Record<string, string>)[e.kind] ?? 'Update' : 'Update';
  const text = e?.kind === 'custom' ? e.note?.trim() || 'Update from the referee' : [player?.name, team?.name].filter(Boolean).join(' · ');
  return (
    <motion.div className="lm-ov lm-ticker" {...common} aria-label={`${title}: ${text}`}>
      <motion.div className="lm-ticker-bar" initial={reduced ? false : { y: '120%' }} animate={phase === 'out' ? { y: '120%' } : { y: 0 }} transition={{ type: 'spring', stiffness: 260, damping: 26 }}>
        <span className="lm-ticker-tag rd-label">
          {e && <EventIcon kind={e.kind} />} {title}
        </span>
        <span className="lm-ticker-min rd-display">{minute}</span>
        <span className="lm-ticker-txt">
          {text}
          {multi ? ` · ${matchName(m, teams)}` : ''}
        </span>
      </motion.div>
    </motion.div>
  );
};

/** A match on the dashboard's compact list (useTournamentLive().matches). */
export interface UpNextMatch {
  id: string;
  code: string | null;
  home_team_id: string | null;
  away_team_id: string | null;
  scheduled_at: string | null;
  venue: string | null;
}

/** The lineup beats: the court comes up, then the reveal starts (ms). */
const REVEAL_LEAD_MS = 700;

/** A match side's lineup for the clips: the captain's, else the squad (list order) on a 2-2-2-1. */
function sideLineup(m: LiveMatch, which: 'home' | 'away', players: PlayersById) {
  const id = which === 'home' ? m.home_team_id : m.away_team_id;
  if (!id) return null;
  const squad = Object.values(players).filter(p => p.team_id === id).map(p => p.id);
  return upNextLineup(m.lineups?.[which] ?? null, squad, m.match_id, id)?.lineup ?? null;
}

/** Players the pitch will show for a lineup. */
const shownCount = (l: { starters: { player_id: string }[] } | null | undefined, players: PlayersById) => (l?.starters ?? []).filter(s => players[s.player_id]).length;

const UP_NEXT_PLAN = { impact: 650, second: 1500, lineups: 3000 };

/**
 * "Up next" (the WhatsApp updates' post for the next match, clip mode: `?clip=next:<matchId>`): the
 * two teams' colours clash on the pitch like a kick-off, UP NEXT lands, then the kick-off time and
 * the turf. Same family and theme as the other moments.
 */
export const UpNextMoment: React.FC<{
  variant: 'stage' | 'phone';
  match: UpNextMatch;
  teamsById: TeamsById;
  reducedMotion: boolean;
  /** Each side's lineup (upNext.ts: the captain's, else the squad on a 2-2-2-1); null: none shown. */
  lineups?: { home: UpNextLineup | null; away: UpNextLineup | null } | null;
  players?: PlayersById;
}> = ({ variant, match: m, teamsById: teams, reducedMotion: reduced, lineups, players = {} }) => {
  const [phase, setPhase] = useState<Phase>(reduced ? 'hit' : 'in');
  const [second, setSecond] = useState(reduced);
  const hasLineups = !!(lineups?.home || lineups?.away);
  const upReveal = hasLineups ? revealPlan(shownCount(lineups?.home?.lineup, players), shownCount(lineups?.away?.lineup, players)) : null;
  const [third, setThird] = useState(false);
  const { dark, light } = useShowInk();
  const themeId = useTheme().themeId;
  useEffect(() => {
    const p = UP_NEXT_PLAN;
    const timers = [
      stageTimeout(() => setPhase('hit'), reduced ? 0 : p.impact),
      stageTimeout(() => setSecond(true), reduced ? 0 : p.second),
      hasLineups ? stageTimeout(() => setThird(true), p.lineups) : null,
      stageTimeout(() => clipState({ state: 'done' }), upReveal ? p.lineups + REVEAL_LEAD_MS + upReveal.end + REVEAL_HOLD_MS : p.lineups + 1800),
    ].filter(Boolean) as ReturnType<typeof stageTimeout>[];
    const cues = [
      ...upNextCues(themeId, (p.second - p.impact) / 1000, null),
      ...(upReveal ? lineupRevealCues(upReveal, (p.lineups - p.impact + REVEAL_LEAD_MS) / 1000) : []),
    ].map(c => ({ ...c, url: siteUrl(c.src) }));
    clipState({ state: 'playing', startedAt: Date.now(), kind: 'up_next', impactMs: p.impact, secondMs: p.second, cues });
    return () => timers.forEach(x => stageClearTimeout(x));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const h = teamOf(teams, m.home_team_id);
  const a = teamOf(teams, m.away_team_id);
  const ph = matchPaint(h ? asTeam(h) : null, dark);
  const pa = matchPaint(a ? asTeam(a) : null, dark);
  const at = m.scheduled_at ? new Date(m.scheduled_at) : null;
  const time = at ? time12(at) : null;
  const day = at ? at.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' }) : null;
  const stage = [stageLabel(m.code), m.venue].filter(Boolean).join(' · ');
  const fx = !reduced && phase !== 'in';
  const style = { '--rd-dark': dark, '--rd-light': light, '--rd-team': ph.fill, '--rd-team-2': ph.second, '--lm-home': ph.fill, '--lm-away': pa.fill, '--lm-home-2': ph.second, '--lm-away-2': pa.second } as React.CSSProperties;
  const side = (t: TeamLike | null, p: TeamPaint, which: 'home' | 'away') => (
    <motion.div className="lm-fo-team" initial={reduced ? false : { x: which === 'home' ? '-45vw' : '45vw', opacity: 0 }} animate={{ x: 0, opacity: 1 }} transition={{ type: 'spring', stiffness: 210, damping: 19, delay: 0.18 }}>
      {t && <ShowCrest team={asTeam(t)} paint={p} monogram={monogram(t.name)} className="lm-crest-l" />}
      <b className="rd-display">{t?.name ?? (which === 'home' ? 'Home' : 'Away')}</b>
    </motion.div>
  );
  return (
    <motion.div
      className="rd-show lm-show lm-whistle lm-upnext"
      style={style}
      data-variant={variant}
      data-phase={phase}
      data-beat={third ? 'lineups' : undefined}
      data-reduced={reduced ? '' : undefined}
      role="status"
      aria-label={`Up next: ${h?.name ?? 'Home'} v ${a?.name ?? 'Away'}${time ? ` at ${time}` : ''}`}
    >
      <div className="rd-layer rd-vignette" />
      <div className="lm-split-bg" aria-hidden>
        <i data-side="home" />
        <i data-side="away" />
      </div>
      {!reduced && <PitchLines />}
      {fx && <Shockwave />}
      {fx && <div className="rd-flash" key="flash" />}
      <div className="lm-show-in lm-hitbox">
        <div className="lm-upnext-a">
        {stage && <div className="lm-kicker rd-label">{stage}</div>}
        <Big text="Up next" phase={phase} reduced={reduced} className="lm-whistle-word">
          {fx && <Echoes text="Up next" delay={0.25} count={2} />}
        </Big>
        <div className="lm-face-off">
          {side(h, ph, 'home')}
          <div className="lm-fo-mid rd-display">
            <span className="lm-fo-v">v</span>
          </div>
          {side(a, pa, 'away')}
        </div>
        {time && (
          <motion.div
            className="lm-upnext-when"
            initial={reduced ? false : { opacity: 0, y: 24, scale: 0.9 }}
            animate={second ? { opacity: 1, y: 0, scale: 1 } : { opacity: 0, y: 24, scale: 0.9 }}
            transition={{ type: 'spring', stiffness: 300, damping: 18 }}
          >
            <b className="rd-display">{time}</b>
            {day && <span className="rd-label">{day}</span>}
          </motion.div>
        )}
        </div>
        {hasLineups && (
          <div className="lm-upnext-b" aria-hidden={!third}>
            {time && (
              <div className="lm-upnext-strip">
                <span className="lm-upnext-strip-word rd-display">Up next</span>
                <span className="lm-upnext-strip-when rd-label">
                  <b className="rd-display">{time}</b>
                  {[day, stage].filter(Boolean).join(' · ')}
                </span>
              </div>
            )}
            {(() => {
              const tag = (which: 'home' | 'away') => {
                const l = lineups?.[which] ?? null;
                const t = which === 'home' ? h : a;
                return (
                  <div className="lm-upnext-team-h" data-side={which} style={{ '--lm-side': (which === 'home' ? ph : pa).fill } as React.CSSProperties}>
                    {t && <Crest team={t} size={variant === 'phone' ? 24 : 40} />}
                    <b className="rd-display">{t?.name ?? (which === 'home' ? 'Home' : 'Away')}</b>
                    <span className="lm-upnext-team-k rd-label">{l ? (l.set ? 'Captain’s lineup' : 'Squad · 2-2-2-1') : 'Lineup to come'}</span>
                  </div>
                );
              };
              return (
                <div className="lm-upnext-court">
                  {tag('away')}
                  {third && (
                    <MatchPitch
                      reveal
                      revealLeadMs={REVEAL_LEAD_MS}
                      homeTeam={h}
                      awayTeam={a}
                      home={lineups?.home?.lineup ?? null}
                      away={lineups?.away?.lineup ?? null}
                      players={players}
                      homeColor={ph.fill}
                      awayColor={pa.fill}
                      homeCaptainId={Object.values(players).find(x => x.team_id === m.home_team_id && x.is_captain)?.id ?? null}
                      awayCaptainId={Object.values(players).find(x => x.team_id === m.away_team_id && x.is_captain)?.id ?? null}
                      label={`${h?.name ?? ''} v ${a?.name ?? ''} lineups`}
                    />
                  )}
                  {tag('home')}
                </div>
              );
            })()}
          </div>
        )}
      </div>
    </motion.div>
  );
};
