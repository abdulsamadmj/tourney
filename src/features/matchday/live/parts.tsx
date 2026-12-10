/**
 * Small shared pieces of the live match screen: the running clock, event icons, the score with its
 * pop, a player's photo or jersey disc. Theme tokens only (live.css).
 */
import React, { useEffect, useRef, useState } from 'react';
import type { LiveMatch, MatchEventKind } from '@/lib/matchday/contract';
import { periodName, readClock } from './clock';
import { isOnAir, type MatchPlayer } from './model';
import { CaptainBadge } from '@/components/ui/CaptainBadge';

/** Re-render every `ms` while `on`. */
export function useNow(on: boolean, ms = 500): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    const t = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(t);
  }, [on, ms]);
  return now;
}

/** The match's state as words: "Half time", "Full time", "Penalties", "2nd half" (null: live, no clock). */
export function statusWord(m: LiveMatch): string | null {
  if (m.status === 'half_time') return 'Half time';
  if (m.status === 'completed') return m.home_pens != null && m.away_pens != null ? 'Full time · pens' : 'Full time';
  if (m.status === 'scheduled') return 'Not started';
  return periodName(m.clock?.period);
}

/**
 * The running clock: "37:12" (cumulative) with added time ("+1:05") and the period; "Half time" /
 * "Full time" when stopped; "Live" without a clock (the fallback feed).
 */
export const LiveClock: React.FC<{ m: LiveMatch; className?: string }> = ({ m, className = '' }) => {
  const running = m.status === 'live' && !!m.clock?.running;
  const now = useNow(running, 500);
  const r = readClock(m.clock, now);
  const word = statusWord(m);
  const showTime = m.status === 'live' && r.mmss;
  return (
    <span className={`lm-clock ${className}`} data-running={running ? '' : undefined} data-status={m.status}>
      {isOnAir(m) && m.status === 'live' && <span className="tv-live-dot" aria-hidden />}
      {showTime ? (
        <>
          <b className="lm-clock-t">{r.mmss}</b>
          {r.addedMmss && <b className="lm-clock-add">{r.addedMmss}</b>}
          {word && <span className="lm-clock-p">{word}</span>}
        </>
      ) : (
        <b className="lm-clock-w">{word ?? 'Live'}</b>
      )}
    </span>
  );
};

/** The score digits; each side pops when it changes (not on first render). */
export const ScoreNums: React.FC<{ home: number; away: number; className?: string }> = ({ home, away, className = '' }) => {
  const prev = useRef<[number, number] | null>(null);
  const [pop, setPop] = useState<'home' | 'away' | null>(null);
  useEffect(() => {
    const p = prev.current;
    prev.current = [home, away];
    if (!p) return;
    const side = home !== p[0] ? 'home' : away !== p[1] ? 'away' : null;
    if (!side) return;
    setPop(side);
    const t = window.setTimeout(() => setPop(null), 1200);
    return () => window.clearTimeout(t);
  }, [home, away]);
  return (
    <span className={`lm-nums ${className}`}>
      <span data-pop={pop === 'home' ? '' : undefined}>{home}</span>
      <i aria-hidden>–</i>
      <span data-pop={pop === 'away' ? '' : undefined}>{away}</span>
    </span>
  );
};

const svg = (children: React.ReactNode, vb = '0 0 24 24') => (
  <svg viewBox={vb} width="1em" height="1em" aria-hidden focusable="false">
    {children}
  </svg>
);

/** One event's icon: ⚽ for goals, real card shapes, arrows for subs, small line icons otherwise. */
export const EventIcon: React.FC<{ kind: MatchEventKind; scored?: boolean }> = ({ kind, scored }) => {
  switch (kind) {
    case 'goal':
    case 'penalty_goal':
      return <span className="lm-ico" data-ico="goal">⚽</span>;
    case 'own_goal':
      return (
        <span className="lm-ico" data-ico="own_goal">
          ⚽<sub>og</sub>
        </span>
      );
    case 'penalty_miss':
      return (
        <span className="lm-ico" data-ico="miss">
          ⚽<s aria-hidden>✕</s>
        </span>
      );
    case 'yellow_card':
      return <span className="lm-ico lm-card" data-c="yellow" />;
    case 'red_card':
      return <span className="lm-ico lm-card" data-c="red" />;
    case 'second_yellow':
      return (
        <span className="lm-ico lm-cards2">
          <i className="lm-card" data-c="yellow" />
          <i className="lm-card" data-c="red" />
        </span>
      );
    case 'substitution':
      return (
        <span className="lm-ico" data-ico="sub">
          {svg(
            <>
              <path d="M7 20V7M3 11l4-4 4 4" fill="none" stroke="var(--lm-in)" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M17 4v13M13 13l4 4 4-4" fill="none" stroke="var(--lm-out)" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
            </>,
          )}
        </span>
      );
    case 'save':
      return <span className="lm-ico" data-ico="save">🧤</span>;
    case 'woodwork':
      return (
        <span className="lm-ico" data-ico="woodwork">
          {svg(<path d="M4 21V5h16v16" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />)}
        </span>
      );
    case 'chance':
      return (
        <span className="lm-ico" data-ico="chance">
          {svg(
            <>
              <circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" strokeWidth="2.2" />
              <circle cx="12" cy="12" r="3" fill="currentColor" />
            </>,
          )}
        </span>
      );
    case 'corner':
    case 'offside':
      return (
        <span className="lm-ico" data-ico={kind}>
          {svg(
            <>
              <path d="M6 22V3" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
              <path d="M6 4h12l-3 4 3 4H6z" fill={kind === 'offside' ? 'var(--lm-warn)' : 'currentColor'} />
            </>,
          )}
        </span>
      );
    case 'injury':
      return (
        <span className="lm-ico" data-ico="injury">
          {svg(<path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6z" fill="var(--lm-out)" />)}
        </span>
      );
    case 'foul':
      return <span className="lm-ico" data-ico="foul">{svg(<path d="M12 3v11M12 19v1.5" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />)}</span>;
    case 'shootout_kick':
      return (
        <span className="lm-ico lm-kick" data-scored={scored ? '' : undefined}>
          {scored ? '✓' : '✕'}
        </span>
      );
    case 'kickoff':
    case 'half_time':
    case 'full_time':
      return (
        <span className="lm-ico" data-ico="whistle">
          {svg(
            <>
              <path d="M3 10a6 6 0 1 0 11.6 2.2L21 10V7H9A6 6 0 0 0 3 10z" fill="currentColor" />
              <circle cx="9" cy="12.5" r="1.8" fill="var(--surface)" />
            </>,
          )}
        </span>
      );
    case 'custom':
    default:
      return (
        <span className="lm-ico" data-ico="note">
          {svg(
            <>
              <circle cx="12" cy="12" r="9.5" fill="none" stroke="currentColor" strokeWidth="2.2" />
              <path d="M12 11v6M12 7v.5" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
            </>,
          )}
        </span>
      );
  }
};

/** A player's photo bare (max width / height only), else the jersey number (or initials) on a disc in team colours. */
export const PlayerFace: React.FC<{ player: MatchPlayer | null | undefined; size: number; fill?: string; ink?: string; className?: string }> = ({ player, size, fill = 'var(--surface-2)', ink = 'var(--ink)', className = '' }) => {
  const [broken, setBroken] = useState(false);
  const cap = player?.is_captain ? <CaptainBadge variant="overlay" size={Math.max(14, Math.round(size * 0.32))} /> : null;
  const face =
    player?.photo_url && !broken ? (
      <img className={`lm-face-img ${className}`} src={player.photo_url} alt="" style={{ maxWidth: size, maxHeight: size }} onError={() => setBroken(true)} draggable={false} />
    ) : (
      <span className={`lm-face-disc rd-display ${className}`} style={{ width: size, height: size, background: fill, color: ink, fontSize: size * 0.46 }} aria-hidden>
        {player?.jersey_number != null ? String(player.jersey_number) : (player?.name ?? '?').split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase()}
      </span>
    );
  if (!cap) return face;
  return (
    <span className="relative inline-flex flex-none" style={{ lineHeight: 0 }}>
      {face}
      {cap}
    </span>
  );
};
