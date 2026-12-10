/**
 * The badminton big screen's boards (docs/design/BADMINTON.md section 3), in the tournament boards'
 * family (tournament.css tv-*: theme tokens, the stage's accent):
 *
 *   courts  while a match is on: a scoreboard per court, broadcast style. Each entry is a row in its
 *           own colours: the players' photos, their names (a pair: one line each), the shuttle on the
 *           serving side, the finished games, the games won and the current game's points, huge.
 *           "GAME POINT" / "MATCH POINT" flags the side one rally away. A court with nothing on shows
 *           what is next on it; every court ends with "Next on Court N".
 *   idle    nothing on: a rotating view of the next match on each court, every category's bracket
 *           (results, the champion once crowned) and the upcoming fixtures. Phone: all of them, one
 *           under the other.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useSfxState } from '@/lib/sfx';
import { CLIP } from '../clip';
import { badmintonPressureCues } from '../cues';
import { playCueSheet } from '../sfx';
import { AnimatePresence, motion } from 'motion/react';
import type { LiveMatch } from '@/lib/matchday/contract';
import { boardAttrs, type TeamsById } from '@/features/tournament/live/visuals/shared';
import { useShowInk } from '@/features/auction/rounds/shared';
import { currentGame, currentGameNumber, gamesLine, gamesWon, parseScore, pressure, server, type BadmintonScore, type Side } from '@/lib/sport/badminton';
import { time12 } from '@/lib/clock12';
import '@/features/auction/rounds/rounds.css';
import '@/features/tournament/live/visuals/tournament.css';
import './badminton.css';
import type { PlayersById } from '../model';
import { EntryFaces, EntryName, FlipNum, Shuttle, entryOf, paintVars, type Entry } from './parts';
import { roundLabel } from '@/lib/sport/luckyLoser';
import { bdMeta, categoryName, championOf, courtsOf, liveScore, previousGames, roundLabelOf, roundsOf, upcomingMatches, type BdBoardMatch, type BdContext, type CourtView } from './model';

export interface BadmintonBoardProps {
  variant: 'stage' | 'phone';
  /** The live feed (on air, plus a just-finished match held a while). */
  live: LiveMatch[];
  /** Every match of the tournament (compact). */
  matches: BdBoardMatch[];
  teamsById: TeamsById;
  players: PlayersById;
  ctx: BdContext;
  reducedMotion: boolean;
  /** Tournament name for the idle header. */
  title?: string | null;
}

const timeOf = (iso: string | null | undefined) => {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime()) ? time12(d) : null;
};

const labelOf = (m: { code?: string | null; category?: string | null }, matches: BdBoardMatch[], ctx: BdContext) => {
  const cat = bdMeta(m).category;
  return [cat ? categoryName(ctx, cat) : null, roundLabelOf(matches, m)].filter(Boolean).join(' · ');
};

/** The live board when a match is on, else the idle rotation. */
export const BadmintonBoard: React.FC<BadmintonBoardProps> = props => {
  const onAir = props.live.length > 0;
  return onAir ? <CourtsBoard {...props} /> : <IdleBoard {...props} />;
};

/* ================================================================== courts */

const CourtsBoard: React.FC<BadmintonBoardProps> = ({ variant, live, matches, teamsById, players, ctx, reducedMotion }) => {
  const courts = courtsOf(ctx.settings.courts, live, matches).filter(c => c.live || c.next || ctx.settings.courts.includes(c.court));
  const onAir = live.filter(m => m.status === 'live' || m.status === 'half_time').length;
  const cols = variant === 'phone' ? 1 : courts.length <= 1 ? 1 : courts.length <= 4 ? 2 : 3;
  return (
    <motion.div className="tv-board bd-board" {...boardAttrs(variant, 'badminton-courts')} data-courts={courts.length} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.35 }}>
      <header className="tv-top">
        <span className="rs-tag rd-display lm-tag">
          {onAir > 0 && <span className="tv-live-dot" aria-hidden />} {onAir > 0 ? 'Live' : 'Result'}
        </span>
        <span className="tv-meta rd-label">
          <b>{onAir}</b> {onAir === 1 ? 'match' : 'matches'} on · {courts.length} court{courts.length === 1 ? '' : 's'}
        </span>
      </header>
      <div className="bd-courts" style={{ '--cols': cols, '--rows': Math.ceil(courts.length / cols) } as React.CSSProperties}>
        {courts.map(c => (
          <CourtPanel key={c.court} c={c} variant={variant} matches={matches} teamsById={teamsById} players={players} ctx={ctx} reducedMotion={reducedMotion} />
        ))}
      </div>
    </motion.div>
  );
};

const CourtPanel: React.FC<{ c: CourtView; variant: 'stage' | 'phone'; matches: BdBoardMatch[]; teamsById: TeamsById; players: PlayersById; ctx: BdContext; reducedMotion: boolean }> = ({ c, matches, teamsById, players, ctx }) => {
  const { dark } = useShowInk();
  const m = c.live;
  const s = m ? liveScore(m, ctx) : null;
  const p = s ? pressure(s) : null;
  const done = m?.status === 'completed';
  const label = m ? labelOf(m, matches, ctx) : c.next ? labelOf(c.next, matches, ctx) : null;
  usePressureSound(m && !done ? m.match_id : null, p ? `${p.kind}:${p.side}:${currentGameNumber(s!)}:${s!.games[s!.games.length - 1].home}-${s!.games[s!.games.length - 1].away}` : null, p?.kind ?? null);
  return (
    <section className="bd-court" data-state={m ? (done ? 'done' : 'live') : c.next ? 'next' : 'free'} aria-label={c.court}>
      <header className="bd-court-h">
        <b className="rd-display">{c.court}</b>
        {label && <span className="bd-court-cat rd-label">{label}</span>}
        <AnimatePresence>
          {p && (
            <motion.span
              key={`${p.kind}:${p.side}`}
              className="bd-flag rd-display"
              data-kind={p.kind}
              style={paintVars(entryOf(p.side === 'home' ? m!.home_team_id : m!.away_team_id, teamsById, players, dark).paint)}
              initial={{ scale: 1.8, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ opacity: 0, scale: 0.8 }}
              transition={{ type: 'spring', stiffness: 420, damping: 18 }}
            >
              {p.kind === 'match_point' ? 'Match point' : 'Game point'}
            </motion.span>
          )}
          {done && (
            <motion.span key="final" className="bd-flag bd-flag-ft rd-display" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
              Final score
            </motion.span>
          )}
        </AnimatePresence>
      </header>
      {m && s ? (
        <Scorecard m={m} s={s} teamsById={teamsById} players={players} pressureSide={p?.side ?? null} />
      ) : c.next ? (
        <NextCard m={c.next} teamsById={teamsById} players={players} big />
      ) : (
        <div className="bd-free rd-label">Court free</div>
      )}
      {m && c.next && (
        <footer className="bd-court-next">
          <span className="rd-label">Next on {c.court}</span>
          <NextCard m={c.next} teamsById={teamsById} players={players} />
        </footer>
      )}
    </section>
  );
};

/**
 * The flag's sound: a murmur and a soft hit when GAME POINT / MATCH POINT lands (not when the board
 * first shows it: a reload is silent). Once per score.
 */
function usePressureSound(matchId: string | null, key: string | null, kind: 'game_point' | 'match_point' | null) {
  const { on: sound } = useSfxState();
  const first = useRef(true);
  useEffect(() => {
    const wasFirst = first.current;
    first.current = false;
    if (wasFirst || !matchId || !key || !kind || CLIP) return;
    playCueSheet(`bd-press:${matchId}:${key}`, badmintonPressureCues(kind), { sound });
  }, [matchId, key]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** The two rows of a court's scoreboard. */
const Scorecard: React.FC<{ m: LiveMatch; s: BadmintonScore; teamsById: TeamsById; players: PlayersById; pressureSide: Side | null }> = ({ m, s, teamsById, players, pressureSide }) => {
  const { dark } = useShowInk();
  const serving = server(s);
  const g = currentGame(s);
  const won = gamesWon(s);
  const prev = previousGames(s);
  const done = m.status === 'completed' || !!s.winner;
  const winner: Side | null = s.winner ?? (done ? (m.home_score > m.away_score ? 'home' : m.away_score > m.home_score ? 'away' : null) : null);
  const multi = s.rules.best_of > 1;
  const row = (side: Side) => {
    const en: Entry = entryOf(side === 'home' ? m.home_team_id : m.away_team_id, teamsById, players, dark, side === 'home' ? 'Home' : 'Away');
    return (
      <div
        className="bd-row"
        data-side={side}
        data-serving={!done && serving === side ? '' : undefined}
        data-pressure={pressureSide === side ? '' : undefined}
        data-win={winner === side ? '' : undefined}
        data-lose={winner && winner !== side ? '' : undefined}
        style={paintVars(en.paint)}
      >
        <span className="bd-row-faces">
          <EntryFaces entry={en} size="var(--bd-row-face)" />
        </span>
        <span className="bd-row-name">
          <EntryName entry={en} />
        </span>
        <span className="bd-row-serve" aria-label={!done && serving === side ? 'Serving' : undefined}>
          {!done && serving === side && <Shuttle />}
        </span>
        {multi && (
          <span className="bd-row-prev rd-display" aria-label="Games">
            {prev.map((x, i) => (
              <i key={i} data-won={x.winner === side ? '' : undefined}>
                {x[side]}
              </i>
            ))}
          </span>
        )}
        {multi && (
          <span className="bd-row-games rd-display" aria-label="Games won">
            <FlipNum value={won[side]} />
          </span>
        )}
        <span className="bd-row-pts rd-display" aria-label="Points">
          {done && multi ? <span className="bd-row-tick">{winner === side ? '✓' : ''}</span> : <FlipNum value={g[side]} />}
        </span>
      </div>
    );
  };
  return (
    <div className="bd-card" data-done={done ? '' : undefined}>
      {row('home')}
      {row('away')}
      <div className="bd-card-foot rd-label">
        {done ? (
          <span>{gamesLine(s)}</span>
        ) : (
          <>
            <span>{multi ? `Game ${currentGameNumber(s)} · best of ${s.rules.best_of}` : `To ${s.rules.points_to_win}`}</span>
            {serving && <span className="bd-card-court">{`${serviceWord(s)} court`}</span>}
          </>
        )}
      </div>
    </div>
  );
};

const serviceWord = (s: BadmintonScore) => {
  const who = server(s);
  if (!who) return '';
  return currentGame(s)[who] % 2 === 0 ? 'Right' : 'Left';
};

/** A scheduled match: time, both entries (photos, names); `big` for a court with nothing on. */
const NextCard: React.FC<{ m: BdBoardMatch; teamsById: TeamsById; players: PlayersById; big?: boolean }> = ({ m, teamsById, players, big }) => {
  const { dark } = useShowInk();
  const h = entryOf(m.home_team_id, teamsById, players, dark, 'To be decided');
  const a = entryOf(m.away_team_id, teamsById, players, dark, 'To be decided');
  const time = timeOf(m.scheduled_at);
  return (
    <div className="bd-nextc" data-big={big ? '' : undefined}>
      {big && <span className="bd-nextc-k rd-label">Next on court</span>}
      {time && <b className="bd-nextc-t rd-display">{time}</b>}
      <span className="bd-nextc-e" data-side="home" style={paintVars(h.paint)}>
        <EntryFaces entry={h} size="var(--bd-next-face)" />
        <EntryName entry={h} />
      </span>
      <span className="bd-nextc-v rd-label">v</span>
      <span className="bd-nextc-e" data-side="away" style={paintVars(a.paint)}>
        <EntryFaces entry={a} size="var(--bd-next-face)" />
        <EntryName entry={a} />
      </span>
    </div>
  );
};

/* ================================================================== idle rotation */

type Slide = { key: string; kind: 'courts' } | { key: string; kind: 'bracket'; category: string } | { key: string; kind: 'upcoming' } | { key: string; kind: 'results' };

/** How long each idle view stays (ms). */
export const IDLE_SLIDE_MS = 14_000;

/** The idle views available now (pure): next per court, each category's bracket, upcoming, results. */
export function idleSlides(matches: BdBoardMatch[], ctx: BdContext): Slide[] {
  const out: Slide[] = [];
  const up = upcomingMatches(matches);
  if (up.length) out.push({ key: 'courts', kind: 'courts' });
  const cats = [...ctx.settings.categories.map(c => c.id)];
  for (const m of matches) {
    const c = bdMeta(m).category;
    if (c && !cats.includes(c)) cats.push(c);
  }
  for (const c of cats) if (roundsOf(matches, c).length) out.push({ key: `b:${c}`, kind: 'bracket', category: c });
  if (up.length > 2) out.push({ key: 'upcoming', kind: 'upcoming' });
  if (matches.some(m => m.status === 'completed')) out.push({ key: 'results', kind: 'results' });
  return out;
}

const IdleBoard: React.FC<BadmintonBoardProps> = props => {
  const { variant, matches, ctx, title } = props;
  const slides = useMemo(() => idleSlides(matches, ctx), [matches, ctx]);
  const [i, setI] = useState(0);
  const phone = variant === 'phone';
  useEffect(() => {
    if (phone || slides.length < 2 || props.reducedMotion) return;
    const t = window.setInterval(() => setI(x => x + 1), IDLE_SLIDE_MS);
    return () => window.clearInterval(t);
  }, [phone, slides.length, props.reducedMotion]);
  const slide = slides.length ? slides[i % slides.length] : null;
  const next = upcomingMatches(matches)[0] ?? null;
  return (
    <motion.div className="tv-board bd-board bd-idle" {...boardAttrs(variant, 'badminton-idle')} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.35 }}>
      <header className="tv-top">
        <span className="rs-tag rd-display">{title || 'Badminton'}</span>
        {!phone && slides.length > 1 && (
          <span className="bd-dots" aria-hidden>
            {slides.map((s, k) => (
              <i key={s.key} data-on={k === i % slides.length ? '' : undefined} />
            ))}
          </span>
        )}
        {next && (
          <span className="tv-next">
            Next match <b className="rd-display">{timeOf(next.scheduled_at) ?? 'soon'}</b>
            {next.venue && <span className="rd-label">{next.venue}</span>}
          </span>
        )}
      </header>
      {phone ? (
        <div className="bd-idle-stack">
          {slides.map(s => (
            <SlideView key={s.key} slide={s} {...props} />
          ))}
          {!slides.length && <div className="tv-empty rd-label">The draw is coming</div>}
        </div>
      ) : (
        <div className="bd-idle-body">
          <AnimatePresence mode="wait">
            {slide ? (
              <motion.div key={slide.key} className="bd-slide" initial={{ opacity: 0, x: 60 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -60 }} transition={{ duration: 0.45, ease: [0.2, 0.8, 0.2, 1] }}>
                <SlideView slide={slide} {...props} />
              </motion.div>
            ) : (
              <motion.div key="none" className="tv-empty rd-label bd-slide">
                The draw is coming
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}
    </motion.div>
  );
};

const SlideView: React.FC<BadmintonBoardProps & { slide: Slide }> = ({ slide, ...p }) => {
  switch (slide.kind) {
    case 'courts':
      return <CourtsNext {...p} />;
    case 'bracket':
      return <CategoryBracket {...p} category={slide.category} />;
    case 'upcoming':
      return <MatchList {...p} kind="upcoming" />;
    case 'results':
      return <MatchList {...p} kind="results" />;
  }
};

/** Next on each court, big. */
const CourtsNext: React.FC<BadmintonBoardProps> = ({ matches, teamsById, players, ctx }) => {
  const courts = courtsOf(ctx.settings.courts, [], matches).filter(c => c.next);
  return (
    <section className="bd-sec">
      <div className="bd-courts" style={{ '--cols': Math.min(2, Math.max(1, courts.length)), '--rows': Math.ceil(courts.length / 2) } as React.CSSProperties}>
        {courts.map(c => (
          <section key={c.court} className="bd-court" data-state="next">
            <header className="bd-court-h">
              <b className="rd-display">{c.court}</b>
              <span className="bd-court-cat rd-label">{labelOf(c.next!, matches, ctx)}</span>
            </header>
            <NextCard m={c.next!} teamsById={teamsById} players={players} big />
          </section>
        ))}
      </div>
    </section>
  );
};

/** A category's bracket: its rounds as columns, each match with its result; the champion at the end. */
const CategoryBracket: React.FC<BadmintonBoardProps & { category: string }> = ({ matches, teamsById, players, ctx, category }) => {
  const { dark } = useShowInk();
  const drawn = roundsOf(matches, category);
  const champ = championOf(matches, category);
  // The rounds still to come, as empty slots (winners and a lucky loser: half the matches, rounded up).
  const rounds: { round: number; label: string; matches: (BdBoardMatch | null)[] }[] = drawn.map(r => ({ ...r, matches: r.matches }));
  let size = drawn.length ? drawn[drawn.length - 1].matches.length : 0;
  let round = drawn.length ? drawn[drawn.length - 1].round : 0;
  while (size > 1 && rounds.length < 8) {
    size = Math.ceil(size / 2);
    round += 1;
    rounds.push({ round, label: roundLabel(round, size), matches: Array.from({ length: size }, () => null) });
  }
  const champEntry = champ ? entryOf(champ.champion, teamsById, players, dark) : null;
  return (
    <section className="bd-sec bd-bracket-sec">
      <h3 className="tv-h rd-label">
        <b>{categoryName(ctx, category)}</b>
      </h3>
      <div className="bd-bracket" style={{ '--rounds': rounds.length + (champEntry ? 1 : 0) } as React.CSSProperties}>
        {rounds.map(r => (
          <div className="bd-bcol" key={r.round}>
            <div className="bd-bcol-h rd-label">{r.label}</div>
            <div className="bd-bcol-list">
              {r.matches.map((m, i) =>
                m ? (
                  <BracketMatch key={m.id} m={m} teamsById={teamsById} players={players} />
                ) : (
                  <div key={`tbd-${i}`} className="bd-bm" data-status="tbd">
                    <span className="bd-bm-e rd-label">To be decided</span>
                  </div>
                ),
              )}
            </div>
          </div>
        ))}
        {champEntry && (
          <div className="bd-bcol bd-bchamp" style={paintVars(champEntry.paint)}>
            <div className="bd-bcol-h rd-label">{ctx.category(category)?.doubles ? 'Champions' : 'Champion'}</div>
            <div className="bd-bchamp-in">
              <EntryFaces entry={champEntry} size="var(--bd-champ-face)" />
              <EntryName entry={champEntry} />
            </div>
          </div>
        )}
      </div>
    </section>
  );
};

/** The score of a finished match: every game ("21-15, 18-21, 21-19"), else the games won. */
export function resultLine(m: BdBoardMatch & { score_detail?: unknown }): string | null {
  if (m.status !== 'completed' && m.status !== 'live') return null;
  if (m.score_detail != null) {
    const s = parseScore(m.score_detail);
    const line = gamesLine(s);
    if (line) return line;
  }
  return m.status === 'completed' ? `${m.home_score}–${m.away_score}` : null;
}

const winnerOf = (m: BdBoardMatch): string | null => m.winner_team_id ?? (m.status === 'completed' ? (m.home_score > m.away_score ? m.home_team_id : m.away_score > m.home_score ? m.away_team_id : null) : null);

const BracketMatch: React.FC<{ m: BdBoardMatch; teamsById: TeamsById; players: PlayersById }> = ({ m, teamsById, players }) => {
  const { dark } = useShowInk();
  const w = winnerOf(m);
  const line = resultLine(m);
  const side = (id: string | null) => {
    const en = entryOf(id, teamsById, players, dark, id ? 'Entry' : m.home_team_id || m.away_team_id ? 'Bye' : 'To be decided');
    return (
      <span className="bd-bm-e" data-win={w && w === id ? '' : undefined} data-lose={w && id && w !== id ? '' : undefined} style={paintVars(en.paint)}>
        <i className="bd-bm-chip" aria-hidden />
        <EntryName entry={en} />
      </span>
    );
  };
  return (
    <div className="bd-bm" data-status={m.status}>
      {side(m.home_team_id)}
      {side(m.away_team_id)}
      <span className="bd-bm-meta rd-label">{m.status === 'live' ? <b>Live</b> : line ?? [timeOf(m.scheduled_at), m.venue].filter(Boolean).join(' · ')}</span>
    </div>
  );
};

/** The next fixtures (time, court, category) or the latest results. */
const MatchList: React.FC<BadmintonBoardProps & { kind: 'upcoming' | 'results' }> = ({ matches, teamsById, players, ctx, kind, variant }) => {
  const { dark } = useShowInk();
  const list =
    kind === 'upcoming'
      ? upcomingMatches(matches).slice(0, variant === 'phone' ? 6 : 8)
      : matches
          .filter(m => m.status === 'completed' && m.home_team_id && m.away_team_id)
          .slice(0, variant === 'phone' ? 6 : 8);
  return (
    <section className="bd-sec">
      <h3 className="tv-h rd-label">{kind === 'upcoming' ? 'Coming up' : 'Latest results'}</h3>
      <ol className="bd-list">
        {list.map(m => {
          const h = entryOf(m.home_team_id, teamsById, players, dark);
          const a = entryOf(m.away_team_id, teamsById, players, dark);
          const w = winnerOf(m);
          return (
            <li key={m.id} className="bd-li">
              <span className="bd-li-when rd-display">{kind === 'upcoming' ? (timeOf(m.scheduled_at) ?? '—') : (resultLine(m) ?? '')}</span>
              <span className="bd-li-meta rd-label">{[m.venue, labelOf(m, matches, ctx)].filter(Boolean).join(' · ')}</span>
              <span className="bd-li-e" data-side="home" data-win={w === m.home_team_id ? '' : undefined} style={paintVars(h.paint)}>
                <EntryFaces entry={h} size="var(--bd-li-face)" />
                <EntryName entry={h} />
              </span>
              <span className="bd-li-v rd-label">v</span>
              <span className="bd-li-e" data-side="away" data-win={w === m.away_team_id ? '' : undefined} style={paintVars(a.paint)}>
                <EntryFaces entry={a} size="var(--bd-li-face)" />
                <EntryName entry={a} />
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
};
