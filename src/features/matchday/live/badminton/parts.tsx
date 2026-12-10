/**
 * Small shared pieces of the badminton big screen: an entry's faces (the players' photos, rounded:
 * they are people, not logos; a monogram disc in the entry's colours without a photo), the
 * shuttle (who serves), the court drawing itself behind a moment, a number that flips when it
 * changes, and the entry's paint (matchPaint: its real colours, never a grey flood).
 */
import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { asTeam, type TeamLike, type TeamsById } from '@/features/tournament/live/visuals/shared';
import type { TeamPaint } from '@/features/auction/rounds/shared';
import { matchPaint } from '../momentFx';
import type { MatchPlayer, PlayersById } from '../model';
import { entryPlayers, initialsOf } from './model';

/** An entry as the screen shows it: its team row, its players, its paint. */
export interface Entry {
  id: string | null;
  team: TeamLike | null;
  /** "Anu Thomas" / "Anu Thomas / Binu Joseph". */
  name: string;
  /** One line per player (doubles: two). */
  lines: string[];
  players: MatchPlayer[];
  paint: TeamPaint;
}

/** The entry of a team id: its players from the squads, its name split per player for doubles. */
export function entryOf(teamId: string | null | undefined, teams: TeamsById, players: PlayersById, dark: string, fallback = 'To be decided'): Entry {
  const team = teamId ? teams[teamId] ?? null : null;
  const ps = entryPlayers(teamId, players);
  const name = team?.name ?? (ps.length ? ps.map(p => p.name).join(' / ') : fallback);
  const lines = ps.length > 1 ? ps.map(p => p.name) : name.includes('/') ? name.split('/').map(s => s.trim()).filter(Boolean) : [name];
  return { id: teamId ?? null, team, name, lines, players: ps, paint: matchPaint(team ? asTeam(team) : null, dark) };
}

/** One person's face: the photo cropped to a circle, else their initials on the entry's colours. */
export const Face: React.FC<{ player: MatchPlayer | null; name: string; size: string; paint: TeamPaint; className?: string; style?: React.CSSProperties }> = ({ player, name, size, paint, className = '', style }) => {
  const [broken, setBroken] = useState(false);
  const url = player?.photo_url && !broken ? player.photo_url : null;
  return (
    <span className={`bd-face ${className}`} style={{ '--s': size, '--bd-face-fill': paint.fill, '--bd-face-edge': paint.second, '--bd-face-ink': paint.ink, ...style } as React.CSSProperties}>
      {url ? <img src={url} alt="" draggable={false} onError={() => setBroken(true)} /> : <b className="rd-display">{initialsOf(player?.name ?? name)}</b>}
    </span>
  );
};

/**
 * An entry's faces: one (singles) or two side by side, overlapping a little (doubles). `slam`:
 * each face lands at its own delay (seconds), big to its size, the player-by-player reveal.
 */
export const EntryFaces: React.FC<{ entry: Entry; size: string; slam?: number[] | null; reduced?: boolean; className?: string }> = ({ entry, size, slam, reduced, className = '' }) => {
  const people: (MatchPlayer | null)[] = entry.players.length ? entry.players.slice(0, 2) : entry.lines.length > 1 ? [null, null] : [null];
  return (
    <span className={`bd-faces ${className}`} data-n={people.length} style={{ '--s': size } as React.CSSProperties}>
      {people.map((p, i) => {
        const face = <Face player={p} name={p?.name ?? entry.lines[i] ?? entry.name} size={size} paint={entry.paint} />;
        if (!slam || reduced) return <span key={i} className="bd-faces-i">{face}</span>;
        return (
          <motion.span
            key={i}
            className="bd-faces-i"
            initial={{ scale: 2.6, opacity: 0, y: '-12%' }}
            animate={{ scale: 1, opacity: 1, y: 0 }}
            transition={{ type: 'spring', stiffness: 420, damping: 17, delay: slam[i] ?? slam[slam.length - 1] ?? 0 }}
          >
            {face}
          </motion.span>
        );
      })}
    </span>
  );
};

/** The entry's name: one line per player (doubles), so long pairs never cut. */
export const EntryName: React.FC<{ entry: Entry; className?: string }> = ({ entry, className = '' }) => (
  <span className={`bd-name ${className}`} data-n={entry.lines.length}>
    {entry.lines.map((l, i) => (
      <span key={i} className="rd-display">
        {l}
      </span>
    ))}
  </span>
);

/** A shuttlecock (who serves). */
export const Shuttle: React.FC<{ className?: string }> = ({ className = '' }) => (
  <svg className={`bd-shuttle ${className}`} viewBox="0 0 32 32" aria-hidden focusable="false">
    <path d="M9 4 L23 4 L19 20 L13 20 Z" fill="currentColor" opacity="0.28" />
    <path d="M9 4 L13 20 M16 4 L16 20 M23 4 L19 20 M10.5 10 L21.5 10 M11.8 15 L20.2 15" stroke="currentColor" strokeWidth="1.4" fill="none" strokeLinecap="round" />
    <path d="M12.5 20 h7 v2.5 a3.5 3.5 0 0 1 -7 0 Z" fill="currentColor" />
  </svg>
);

/**
 * A badminton court drawing itself in, faint, behind a moment (the shared PitchLines' sibling):
 * the outer lines, the singles sidelines, the net and both short service lines.
 */
export const CourtLines: React.FC<{ portrait?: boolean }> = ({ portrait }) => (
  <svg className="lm-pitch bd-court-lines" viewBox={portrait ? '0 0 900 1600' : '0 0 1600 900'} preserveAspectRatio="xMidYMid slice" aria-hidden>
    {portrait ? (
      <g>
        <rect x="200" y="160" width="500" height="1280" pathLength={1} />
        <line x1="236" y1="160" x2="236" y2="1440" pathLength={1} />
        <line x1="664" y1="160" x2="664" y2="1440" pathLength={1} />
        <line x1="170" y1="800" x2="730" y2="800" pathLength={1} className="bd-net" />
        <line x1="200" y1="650" x2="700" y2="650" pathLength={1} />
        <line x1="200" y1="950" x2="700" y2="950" pathLength={1} />
        <line x1="450" y1="160" x2="450" y2="650" pathLength={1} />
        <line x1="450" y1="950" x2="450" y2="1440" pathLength={1} />
      </g>
    ) : (
      <g>
        <rect x="160" y="200" width="1280" height="500" pathLength={1} />
        <line x1="160" y1="236" x2="1440" y2="236" pathLength={1} />
        <line x1="160" y1="664" x2="1440" y2="664" pathLength={1} />
        <line x1="800" y1="170" x2="800" y2="730" pathLength={1} className="bd-net" />
        <line x1="650" y1="200" x2="650" y2="700" pathLength={1} />
        <line x1="950" y1="200" x2="950" y2="700" pathLength={1} />
        <line x1="160" y1="450" x2="650" y2="450" pathLength={1} />
        <line x1="950" y1="450" x2="1440" y2="450" pathLength={1} />
      </g>
    )}
  </svg>
);

/** A number that flips over when it changes (never on the first render). */
export const FlipNum: React.FC<{ value: number | string; className?: string }> = ({ value, className = '' }) => {
  const prev = useRef(value);
  const [flip, setFlip] = useState<{ from: number | string; n: number } | null>(null);
  useEffect(() => {
    if (prev.current === value) return;
    setFlip(f => ({ from: prev.current, n: (f?.n ?? 0) + 1 }));
    prev.current = value;
    const t = window.setTimeout(() => setFlip(null), 900);
    return () => window.clearTimeout(t);
  }, [value]);
  return (
    <span className={`bd-flipnum ${className}`} data-flip={flip ? '' : undefined}>
      {flip && (
        <b key={`o${flip.n}`} className="bd-flip-old" aria-hidden>
          {flip.from}
        </b>
      )}
      <b key={flip ? `n${flip.n}` : 'v'} className={flip ? 'bd-flip-new' : undefined}>
        {value}
      </b>
    </span>
  );
};

/** CSS variables of an entry's paint (`--bd-c`, `--bd-c2`, `--bd-ink`). */
export const paintVars = (p: TeamPaint): React.CSSProperties => ({ '--bd-c': p.fill, '--bd-c2': p.second, '--bd-ink': p.ink }) as React.CSSProperties;
