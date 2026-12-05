import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { Player, Team } from '@/types/database.types';
import { monogram, readableInk, teamFill, useCountdown } from '../../live';
import { CrestTile, FlapRow } from './Flap';
import { useTeamBadge } from '../../console/TeamBadge';
import { stageClearTimeout, stageNow, stageTimeout } from '../../live/stageClock';

export const BG_HEX = '#0C0B09';
export const AMBER = 'var(--accent)';

export const teamInk = (t: Team) => readableInk(teamFill(t, BG_HEX), BG_HEX);
export const fillOf = (t: Team) => teamFill(t, BG_HEX);
export const two = (n: number) => String(Math.max(0, n)).padStart(2, '0');

const POS: Record<string, string> = { ALL_ROUNDER: 'UTL', GOALKEEPER: 'GK' };
export const posLabel = (p: string | null | undefined) => (p ? POS[p] ?? p.toUpperCase() : '');

/** First name(s) and surname: the surname is the L1 line. */
export function splitName(full: string): { first: string; last: string } {
  const parts = full.trim().split(/\s+/);
  if (parts.length < 2) return { first: '', last: parts[0] ?? '' };
  return { first: parts.slice(0, -1).join(' '), last: parts[parts.length - 1] };
}

/** "D. Okafor" style short name. */
export function shortName(full: string | null | undefined): string {
  const parts = (full ?? '').trim().split(/\s+/);
  return parts.length > 1 ? `${parts[0][0]}. ${parts.slice(1).join(' ')}` : parts[0] ?? '';
}

/** Team crest: the club badge on a flap plate, else the monogram on the team's colour; a seam across the middle like a flap. */
export function Crest({ team, className, style }: { team: Team; className?: string; style?: React.CSSProperties }) {
  const badge = useTeamBadge(team);
  const fill = fillOf(team);
  const edge = fill !== team.primary_color ? team.primary_color : undefined;
  return <CrestTile label={monogram(team.name)} fill={fill} ink={teamInk(team)} edge={edge} badge={badge} stripe={team.primary_color || fill} className={className} style={style} />;
}

/** Full-colour headshot, cover, eyes in the upper third. Cross-fades between players. */
export const Photo: React.FC<{ player: Player | null; className?: string; style?: React.CSSProperties; reduced: boolean; dim?: boolean }> = ({
  player,
  className,
  style,
  reduced,
  dim,
}) => (
  <div className={`sf-photo ${className ?? ''}`} style={style} data-sf-photo="">
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={player?.id ?? 'none'}
        className="absolute inset-0"
        initial={{ opacity: 0 }}
        animate={{ opacity: dim ? 0.45 : 1, transition: { duration: reduced ? 0.15 : 0.22, ease: 'linear' } }}
        exit={{ opacity: 0, transition: { duration: reduced ? 0.15 : 0.12, ease: 'linear' } }}
      >
        {player?.photo_url ? (
          <img src={player.photo_url} alt={player.full_name} draggable={false} />
        ) : player ? (
          <div className="sf-photo-mono">{monogram(player.full_name)}</div>
        ) : null}
      </motion.div>
    </AnimatePresence>
  </div>
);

/** The bid clock on flaps, m:ss. Held: frozen and muted. Last 10s: amber digits. */
export const ClockTiles: React.FC<{ endsAt: number | null; held: boolean }> = ({ endsAt, held }) => {
  const live = useCountdown(held ? null : endsAt);
  const frozen = useRef<number | null>(null);
  if (!held) frozen.current = live;
  const left = held ? frozen.current : live;
  const s = left == null ? null : Math.ceil(left - 0.001);
  const late = s != null && s <= 10;
  if (s == null) return null;
  const text = `${Math.floor(s / 60)}:${two(s % 60)}`;
  return (
    <FlapRow
      text={text}
      length={4}
      kind="digits"
      steps={0}
      stagger={0}
      ink={held || s == null ? 'var(--muted)' : late ? AMBER : 'var(--ink)'}
      weight={6}
      label={s == null ? 'No clock' : `${s} seconds left`}
    />
  );
};

/** Keep a value from changing until `until` (epoch ms), e.g. a purse during the sold ceremony. */
export function useHoldUntil(until: number | null) {
  const [, force] = useState(0);
  useEffect(() => {
    if (!until) return;
    const ms = until - stageNow();
    if (ms <= 0) return;
    const t = stageTimeout(() => force(x => x + 1), ms + 10);
    return () => stageClearTimeout(t);
  }, [until]);
  return until != null && stageNow() < until;
}
