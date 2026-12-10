/**
 * A category's round drawn (clip `round:<category>:<round>`, and on the big screen whenever a new
 * round's matches appear): the fixtures reveal's family (FixturesReveal: intro title, then a lockup
 * per fixture that whips into its slot on the board) for one category and round.
 *
 *   intro   the category over an outlined marquee, the round ("SEMI-FINALS") slams in.
 *   card    per pairing: the home entry sweeps in from the left and the away from the right in their
 *           colours with their photos, they lock on the VS (flash, sparks, shake, the slam), the time
 *           and court are stamped under it, the card lands in its slot on the board below. A lucky
 *           loser carries the tag.
 *   outro   the round's board settles, the hall applauds.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useTheme } from '@/theme/ThemeProvider';
import { useShowInk, rand } from '@/features/auction/rounds/shared';
import { stageClearTimeout, stageTimeout } from '@/features/auction/live/stageClock';
import { time12 } from '@/lib/clock12';
import { numberWords } from '@/lib/announcer/numbers';
import { badmintonRoundCues } from '../cues';
import { Shockwave, chroma } from '../momentFx';
import { useBdTimeline, BigWord, type BdMomentShared } from './BadmintonMoment';
import { CourtLines, EntryFaces, EntryName, entryOf, paintVars, type Entry } from './parts';
import { categoryName, luckyLosersOf, roundMatches, spokenEntry, type BdBoardMatch } from './model';
import { roundLabel } from '@/lib/sport/luckyLoser';

/** The reveal's timeline (ms from its start): the intro's impact, each card's beats, the outro. */
export function roundRevealPlan(cards: number, reduced: boolean): { impact: number; cards: { in: number; lock: number; stamp: number; land: number }[]; outro: number; end: number } {
  if (reduced) return { impact: 0, cards: Array.from({ length: cards }, () => ({ in: 0, lock: 0, stamp: 0, land: 0 })), outro: 0, end: 4000 };
  const step = cards > 8 ? 820 : cards > 4 ? 1000 : 1250;
  const first = 1600;
  const list = Array.from({ length: cards }, (_, i) => {
    const s = first + i * step;
    return { in: s, lock: s + 420, stamp: s + Math.round(step * 0.62), land: s + step - 120 };
  });
  const outro = first + cards * step + 100;
  return { impact: 450, cards: list, outro, end: outro + 2800 };
}

const timeOf = (iso: string | null) => {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime()) ? time12(d) : null;
};

export const BadmintonRoundReveal: React.FC<BdMomentShared & { category: string; round: number; momentKey: string }> = props => {
  const { variant, category, round, teamsById, players, matches, ctx, reducedMotion: reduced } = props;
  const { dark, light } = useShowInk();
  const theme = useTheme().themeId;
  const list = useMemo(() => roundMatches(matches, category, round), [matches, category, round]);
  const lucky = useMemo(() => luckyLosersOf(matches, category, round), [matches, category, round]);
  const plan = useMemo(() => roundRevealPlan(list.length, reduced), [list.length, reduced]);
  const label = roundLabel(round, Math.max(1, list.length));
  const final = list.length === 1;
  const catName = categoryName(ctx, category);
  const doubles = ctx.category(category)?.doubles ?? false;
  const entries = (m: BdBoardMatch): [Entry, Entry] => [entryOf(m.home_team_id, teamsById, players, dark, 'Bye'), entryOf(m.away_team_id, teamsById, players, dark, 'Bye')];
  const first = list[0] ? entries(list[0]) : null;
  const luckyName = [...lucky].map(id => teamsById[id]?.name).find(Boolean) ?? null;
  const spoken = /^round/i.test(label) ? label.replace(/\d+/g, d => numberWords(Number(d))).toLowerCase() : label.toLowerCase();

  const t = useBdTimeline({
    momentKey: props.momentKey,
    clipKind: 'bd_round',
    plan: { impact: plan.impact, end: plan.end },
    reduced,
    cues: badmintonRoundCues(
      theme,
      plan.cards.map(c => (c.lock - plan.impact) / 1000),
      (plan.outro - plan.impact) / 1000,
    ),
    narration: {
      kind: 'badminton',
      moment: 'round',
      key: `round:${category}:${round}`,
      ctx: { category: catName, round: spoken, final, count: list.length, first: first ? { home: spokenEntry(first[0].name), away: spokenEntry(first[1].name) } : null, lucky: luckyName ? spokenEntry(luckyName) : null, luckyPair: !!luckyName && luckyName.includes('/') },
    },
    onDone: props.onDone,
    cut: props.cut,
  });

  // The beat clock: re-render at each card's beats.
  const [now, setNow] = useState(reduced ? plan.end : 0);
  useEffect(() => {
    if (reduced) return;
    const marks = [plan.impact, ...plan.cards.flatMap(c => [c.in, c.lock, c.stamp, c.land]), plan.outro];
    const timers = marks.map(ms => stageTimeout(() => setNow(n => Math.max(n, ms)), ms));
    return () => timers.forEach(x => stageClearTimeout(x));
  }, [plan, reduced]);

  const active = plan.cards.findIndex(c => now >= c.in && now < c.land);
  const landed = plan.cards.filter(c => now >= c.land).length;
  const phase = t.phase;
  const intro = !reduced && now < (plan.cards[0]?.in ?? plan.outro);
  const outro = reduced || now >= plan.outro;
  const phone = variant === 'phone';
  // The entries' own colours run through the reveal's light (most vivid first), never a grey show.
  const palette = list
    .flatMap(m => entries(m))
    .filter(en => en.id)
    .map(en => en.paint.fill)
    .sort((a, b) => chroma(b) - chroma(a));
  const style = {
    '--rd-dark': dark,
    '--rd-light': light,
    '--rd-glow': palette[0] ?? 'var(--accent)',
    '--bd-n': list.length,
    ...(palette[0] ? { '--bd-p1': palette[0], '--bd-p2': palette[1] ?? palette[0], '--bd-p3': palette[2] ?? palette[0] } : {}),
  } as React.CSSProperties;

  return (
    <motion.div
      className="rd-show lm-show bd-show bd-round"
      style={style}
      data-variant={variant}
      data-phase={phase}
      data-stage={outro ? 'outro' : intro ? 'intro' : 'card'}
      data-final={final ? '' : undefined}
      data-reduced={reduced ? '' : undefined}
      data-bd-moment="round"
      initial={{ opacity: 0 }}
      animate={{ opacity: phase === 'out' ? 0 : 1 }}
      exit={{ opacity: 0, transition: { duration: 0.3 } }}
      transition={{ duration: 0.3 }}
      role="status"
      aria-live="polite"
      aria-label={`${catName}: ${label} drawn, ${list.length} match${list.length === 1 ? '' : 'es'}`}
    >
      <div className="rd-layer rd-vignette" />
      <div className="rd-layer bd-round-bg" aria-hidden />
      {!reduced && <CourtLines portrait={phone} />}
      {!reduced && phase !== 'in' && intro && <Shockwave delay={0.02} at={{ x: '50%', y: '38%' }} />}

      <header className="bd-round-head">
        <span className="rd-tag rd-display">{doubles ? 'Doubles draw' : 'The draw'}</span>
        <span className="bd-round-title rd-display">{catName}</span>
        <span className="bd-round-count rd-label">
          <b>{Math.min(list.length, landed + (active >= 0 ? 1 : 0))}</b> / {list.length}
        </span>
      </header>

      <div className="bd-round-hero">
        <AnimatePresence>
          {intro && (
            <motion.div key="intro" className="bd-round-intro" exit={{ opacity: 0, scale: 0.9, transition: { duration: 0.3 } }}>
              <div className="bd-marquee rd-display" aria-hidden>
                {[0, 1, 2].map(r => (
                  <div key={r} data-row={r}>
                    {Array.from({ length: 6 }, (_, i) => (
                      <span key={i}>{catName} ·</span>
                    ))}
                  </div>
                ))}
              </div>
              <div className="lm-kicker rd-label">{catName}</div>
              <BigWord text={final ? 'The final' : label} phase={phase} reduced={reduced} className="bd-round-word" />
              <div className="bd-round-sub rd-label">
                {list.length} match{list.length === 1 ? '' : 'es'}
                {lucky.size ? ' · lucky loser in' : ''}
              </div>
            </motion.div>
          )}
          {active >= 0 && list[active] && <Lockup key={list[active].id} m={list[active]} entries={entries(list[active])} beats={plan.cards[active]} now={now} lucky={lucky} variant={variant} final={final} index={active} />}
        </AnimatePresence>
        {outro && (
          <motion.div className="bd-round-done" initial={reduced ? false : { opacity: 0, y: -16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4 }}>
            <span className="lm-kicker rd-label">{catName}</span>
            <b className="rd-display">{final ? 'The final' : label}</b>
          </motion.div>
        )}
      </div>

      <div className="bd-round-board" data-n={list.length}>
        {list.map((m, i) => {
          const on = reduced || now >= plan.cards[i].land;
          const [h, a] = entries(m);
          return (
            <div className="bd-slot" key={m.id} data-on={on ? '' : undefined} data-fresh={on && !reduced && now - plan.cards[i].land < 700 ? '' : undefined}>
              {on ? (
                <>
                  <SlotSide entry={h} lucky={!!h.id && lucky.has(h.id)} />
                  <span className="bd-slot-v rd-label">v</span>
                  <SlotSide entry={a} lucky={!!a.id && lucky.has(a.id)} />
                  <span className="bd-slot-when rd-label">{[timeOf(m.scheduled_at), m.venue].filter(Boolean).join(' · ') || ' '}</span>
                </>
              ) : (
                <span className="bd-slot-empty rd-label">{i + 1}</span>
              )}
            </div>
          );
        })}
      </div>
    </motion.div>
  );
};

const SlotSide: React.FC<{ entry: Entry; lucky: boolean }> = ({ entry, lucky }) => (
  <span className="bd-slot-side" style={paintVars(entry.paint)}>
    <EntryFaces entry={entry} size="var(--bd-slot-face)" />
    <span className="bd-slot-name">
      <EntryName entry={entry} />
      {lucky && <i className="bd-lucky rd-label">Lucky loser</i>}
    </span>
  </span>
);

/** One pairing's lockup on the hero stage: sweep in, lock on the VS, stamp the time, fly down. */
const Lockup: React.FC<{
  m: BdBoardMatch;
  entries: [Entry, Entry];
  beats: { in: number; lock: number; stamp: number; land: number };
  now: number;
  lucky: Set<string>;
  variant: 'stage' | 'phone';
  final: boolean;
  index: number;
}> = ({ m, entries: [h, a], beats, now, lucky, variant, final, index }) => {
  const locked = now >= beats.lock;
  const stamped = now >= beats.stamp;
  const phone = variant === 'phone';
  const size = phone ? 'min(22vw, 92px)' : 'min(17vh, 180px)';
  const when = [timeOf(m.scheduled_at), m.venue].filter(Boolean).join(' · ');
  const side = (en: Entry, s: 'home' | 'away') => (
    <motion.div
      className="bd-lock-side"
      data-side={s}
      style={paintVars(en.paint)}
      initial={{ x: s === 'home' ? '-60vw' : '60vw', opacity: 0, skewX: s === 'home' ? -14 : 14 }}
      animate={{ x: 0, opacity: 1, skewX: 0 }}
      transition={{ type: 'spring', stiffness: 230, damping: 20 }}
    >
      <EntryFaces entry={en} size={size} />
      <EntryName entry={en} className="bd-lock-name" />
      {en.id && lucky.has(en.id) && <i className="bd-lucky rd-label">Lucky loser</i>}
    </motion.div>
  );
  return (
    <motion.div className="bd-lock" data-locked={locked ? '' : undefined} exit={{ y: phone ? '30vh' : '38vh', scale: 0.4, opacity: 0, transition: { duration: 0.32, ease: [0.6, 0, 0.9, 0.4] } }}>
      <div className="bd-lock-tag rd-label">{final ? 'The final' : `Match ${index + 1}`}</div>
      <div className="bd-lock-row">
        {side(h, 'home')}
        <motion.span className="bd-lock-vs rd-display" initial={{ scale: 3, opacity: 0 }} animate={locked ? { scale: 1, opacity: 1 } : { scale: 3, opacity: 0 }} transition={{ type: 'spring', stiffness: 500, damping: 18 }}>
          v
        </motion.span>
        {side(a, 'away')}
      </div>
      {locked && <div className="rd-flash bd-lock-flash" />}
      {locked && <LockSparks seed={index} />}
      <motion.div className="bd-lock-when rd-display" initial={{ scale: 2.2, opacity: 0, rotate: -6 }} animate={stamped ? { scale: 1, opacity: 1, rotate: -2 } : { scale: 2.2, opacity: 0, rotate: -6 }} transition={{ type: 'spring', stiffness: 420, damping: 16 }}>
        {when || 'Time to come'}
      </motion.div>
    </motion.div>
  );
};

const LockSparks: React.FC<{ seed: number }> = ({ seed }) => (
  <div className="rd-sparks" data-mode="out" aria-hidden>
    {Array.from({ length: 22 }, (_, i) => (
      <i
        key={i}
        className="rd-spark"
        style={
          {
            '--a': `${(i / 22) * 360 + rand(i + seed * 31, 1) * 12}deg`,
            '--r': `${22 + rand(i + seed * 31, 2) * 26}vmax`,
            '--d': `${0.8 + rand(i + seed * 31, 3) * 0.6}s`,
            '--s': `${4 + rand(i + seed * 31, 4) * 7}px`,
          } as React.CSSProperties
        }
      />
    ))}
  </div>
);
