/**
 * Badminton screens' shared pieces (docs/design/BADMINTON.md section 3): the tournament's entries
 * and matches (live), category chips, an entry's line (players' photos, names), and a match row
 * (time, court, round, both entries with the points of every game). Mobile first, every theme
 * through the tf-* tokens. Entries have no logo: the players' photos, else the monogram crest.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { dataService } from '@/lib/supabase/dataService';
import { useTournamentPath } from '@/features/tournament/TournamentContext';
import { Crest } from '@/components/ui/Crest';
import { PlayerPhoto } from '@/components/ui/PlayerCard';
import { LiveIndicator, Tag } from '@/components/ui/Badge';
import { time12 } from '@/lib/clock12';
import { badmintonSettings, categoryOf, parseScore, type BadmintonCategory, type BadmintonScore, type BadmintonSettings } from '@/lib/sport/badminton';
import { isBye, positionOf, roundOf } from '@/lib/sport/badmintonDraw';
import { roundLabel } from '@/lib/sport/luckyLoser';
import type { Match, Player, Team, TournamentSettings } from '@/types/database.types';

/* ------------------------------------------------------------------ data */

export interface BadmintonData {
  teams: Team[];
  matches: Match[];
  players: Player[];
  loading: boolean;
  reload: () => Promise<void>;
  teamById: Map<string, Team>;
}

/** The tournament's entries and matches, refreshed on every live match change. */
export function useBadmintonData(tournamentId: string): BadmintonData {
  const [teams, setTeams] = useState<Team[]>([]);
  const [matches, setMatches] = useState<Match[]>([]);
  const [players, setPlayers] = useState<Player[]>([]);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    const [t, m, p] = await Promise.all([
      dataService.getTeams(tournamentId),
      dataService.getMatches(tournamentId),
      dataService.getPlayers(tournamentId).catch(() => [] as Player[]),
    ]);
    // Squads carry the fresh player rows (a photo or a name changed since the squad was read).
    const byId = new Map(p.map(x => [x.id, x]));
    setTeams(t.map(team => ({ ...team, members: team.members?.map(mm => ({ ...mm, player: byId.get(mm.player_id) ?? mm.player })) })));
    setPlayers(p);
    setMatches(m);
  }, [tournamentId]);
  useEffect(() => {
    let alive = true;
    let unsubscribe: (() => void) | undefined;
    load()
      .then(() => {
        if (alive) unsubscribe = dataService.subscribeLiveMatches(tournamentId, () => void load().catch(() => undefined));
      })
      .catch(err => console.error('Failed to load the badminton data', err))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
      unsubscribe?.();
    };
  }, [tournamentId, load]);
  const teamById = useMemo(() => new Map(teams.map(t => [t.id, t])), [teams]);
  // Matches embed their sides' rows: take the fresh entries instead (players included).
  const fresh = useMemo(() => matches.map(m => ({ ...m, home_team: (m.home_team_id && teamById.get(m.home_team_id)) || m.home_team, away_team: (m.away_team_id && teamById.get(m.away_team_id)) || m.away_team })), [matches, teamById]);
  return { teams, matches: fresh, players, loading, reload: load, teamById };
}

export const settingsOf = (settings: Pick<TournamentSettings, 'extra_settings'> | null | undefined): BadmintonSettings => badmintonSettings(settings?.extra_settings);

/** A match's score, when it has one. */
export const scoreOfMatch = (m: Pick<Match, 'score_detail'>): BadmintonScore | null => (m.score_detail == null ? null : parseScore(m.score_detail));

/** The players of an entry, in squad order. */
export const entryPlayers = (team: Team | null | undefined): Player[] =>
  (team?.members ?? []).map(m => m.player).filter((p): p is Player => !!p);

/** An entry a player is in: its category (null when the category was removed) and their doubles partner. */
export interface PlayerEvent {
  team: Team;
  category: BadmintonCategory | null;
  partner: Player | null;
}

/**
 * A player's events: every entry they are in, in category order. A person in two events usually
 * has two player rows (one per entry), so this is mostly one event.
 */
export function playerEventsOf(playerId: string, teams: readonly Team[], settings: BadmintonSettings): PlayerEvent[] {
  const order = (e: PlayerEvent) => (e.category ? settings.categories.indexOf(e.category) : settings.categories.length);
  return teams
    .filter(t => t.members?.some(m => m.player_id === playerId))
    .map(team => ({ team, category: categoryOf(settings, team.category), partner: entryPlayers(team).find(p => p.id !== playerId) ?? null }))
    .sort((a, b) => order(a) - order(b));
}

/** "Men's Singles", "Mixed Doubles · with Meera". */
export const playerEventLabel = (e: PlayerEvent) => `${e.category?.name ?? 'No category'}${e.partner ? ` · with ${e.partner.full_name}` : ''}`;

/** "Round 1", "Semi-finals", "Final" for every match (by its category's round size). */
export function useRoundLabels(matches: readonly Match[]): (m: Match) => string {
  return useMemo(() => {
    const size = new Map<string, number>();
    for (const m of matches) {
      const k = `${m.category ?? ''}|${roundOf(m)}`;
      size.set(k, (size.get(k) ?? 0) + 1);
    }
    return (m: Match) => roundLabel(roundOf(m), size.get(`${m.category ?? ''}|${roundOf(m)}`) ?? 1);
  }, [matches]);
}

/** Matches in play order: time, then number. */
export const byTime = (a: Match, b: Match) => (a.scheduled_at ?? '9999').localeCompare(b.scheduled_at ?? '9999') || a.match_number - b.match_number;

/** Bracket order inside a round. */
export const byPosition = (a: Match, b: Match) => positionOf(a) - positionOf(b) || a.match_number - b.match_number;

export const timeOf = (m: Pick<Match, 'scheduled_at'>) => (m.scheduled_at ? time12(new Date(m.scheduled_at)) : 'TBD');

/* ------------------------------------------------------------------ category chips */

/** Category filter: "All" then one chip per category; scrolls sideways on a phone. */
export const CategoryChips: React.FC<{
  categories: readonly BadmintonCategory[];
  value: string | null;
  onChange: (id: string | null) => void;
  counts?: Record<string, number>;
  all?: boolean;
}> = ({ categories, value, onChange, counts, all = true }) => (
  <div className="-mx-4 px-4 sm:mx-0 sm:px-0 overflow-x-auto">
    <div className="tf-seg whitespace-nowrap" role="group" aria-label="Category" data-testid="category-chips">
      {all && (
        <button type="button" className="tf-seg-btn" aria-pressed={value === null} onClick={() => onChange(null)}>
          All
        </button>
      )}
      {categories.map(c => (
        <button key={c.id} type="button" className="tf-seg-btn" aria-pressed={value === c.id} onClick={() => onChange(c.id)} title={c.name} data-testid={`category-chip-${c.id}`}>
          <span className="sm:hidden">{c.id}</span>
          <span className="hidden sm:inline">{c.name}</span>
          {counts && <span className="tf-seg-count">{counts[c.id] ?? 0}</span>}
        </button>
      ))}
    </div>
  </div>
);

/* ------------------------------------------------------------------ entries */

/** The players' photos (overlapping for doubles), else the entry's monogram crest. */
export const EntryFace: React.FC<{ team: Team | null | undefined; size?: number }> = ({ team, size = 28 }) => {
  const players = entryPlayers(team);
  if (!team) return <span className="shrink-0" style={{ width: size, height: size }} aria-hidden />;
  if (!players.some(p => p.photo_url)) return <Crest team={team} size={size} />;
  return (
    <span className="flex -space-x-2 shrink-0" aria-hidden>
      {players.slice(0, 2).map(p => (
        <PlayerPhoto key={p.id} player={p} fill={team.primary_color} fullColor className="ring-2 ring-surface rounded-full" style={{ width: size, height: size }} />
      ))}
    </span>
  );
};

/** An entry's name: both players for doubles, one per line on a phone. */
export const EntryName: React.FC<{ team: Team | null | undefined; placeholder?: string; className?: string }> = ({ team, placeholder = 'To be decided', className = '' }) => {
  const players = entryPlayers(team);
  if (!team) return <span className={`italic text-muted ${className}`}>{placeholder}</span>;
  if (players.length < 2) return <span className={className}>{team.name}</span>;
  return (
    <span className={className}>
      {players.map((p, i) => (
        <React.Fragment key={p.id}>
          {i > 0 && <span className="hidden sm:inline text-muted font-normal"> / </span>}
          <span className="max-sm:block">{p.full_name}</span>
        </React.Fragment>
      ))}
    </span>
  );
};

/* ------------------------------------------------------------------ a match */

/** Who won, as a side. */
export function winnerSideOf(m: Match): 'home' | 'away' | null {
  if (m.winner_team_id) return m.winner_team_id === m.home_team_id ? 'home' : m.winner_team_id === m.away_team_id ? 'away' : null;
  if (m.status !== 'completed' || m.home_score === m.away_score) return null;
  return m.home_score > m.away_score ? 'home' : 'away';
}

/**
 * One match: time and court, the round and code, both entries with the points of every game (the
 * game being played in the accent), the games won. A bye says so.
 */
export const BadmintonMatchRow: React.FC<{
  match: Match;
  teamById: Map<string, Team>;
  label?: string;
  category?: BadmintonCategory | null;
  /** Show the category name (the "All" list). */
  showCategory?: boolean;
  aside?: React.ReactNode;
}> = ({ match, teamById, label, category, showCategory, aside }) => {
  const path = useTournamentPath();
  const score = scoreOfMatch(match);
  const live = match.status === 'live';
  const done = match.status === 'completed';
  const win = done ? winnerSideOf(match) : null;
  const bye = isBye(match);
  const games = (score?.games ?? []).filter((g, i, all) => g.home || g.away || (live && i === all.length - 1));
  const sides = (['home', 'away'] as const).map(side => {
    const id = side === 'home' ? match.home_team_id : match.away_team_id;
    return { side, team: (side === 'home' ? match.home_team : match.away_team) ?? (id ? teamById.get(id) : undefined) ?? null };
  });
  const body = (
    <div className="tf-panel overflow-hidden transition-colors hover:border-muted" style={{ boxShadow: 'none' }} data-testid="badminton-match" data-code={match.code ?? undefined}>
      <div className="grid grid-cols-[64px_minmax(0,1fr)] sm:grid-cols-[84px_minmax(0,1fr)]">
        <div className={`flex flex-col items-center justify-center gap-1 px-1 py-2 border-r border-line ${live ? 'bg-accent text-accent-ink' : 'bg-surface-2/50'}`}>
          {live ? (
            <span className="font-mono font-bold text-[11px] uppercase tracking-wider">Live</span>
          ) : (
            <span className="font-mono font-bold text-[13px] sm:text-[15px] tabular-nums leading-none text-center">{bye ? 'Bye' : timeOf(match)}</span>
          )}
          {match.venue && <span className={`font-mono text-[10px] sm:text-[11px] leading-none ${live ? '' : 'text-muted'}`}>{match.venue}</span>}
        </div>
        <div className="min-w-0">
          <div className="flex items-center justify-between gap-2 px-3 pt-2 tf-label !text-[10px]">
            <span className="truncate">
              {showCategory && category ? `${category.name} · ` : ''}
              {label}
              {match.code ? <span className="ml-2 opacity-70">{match.code}</span> : null}
            </span>
            <span className="shrink-0">{live ? <LiveIndicator label="Live" /> : done && !bye ? <Tag tone="ink" stamp>Final</Tag> : null}</span>
          </div>
          {sides.map(({ side, team }, i) => {
            const lost = win && win !== side;
            const placeholder = bye && !team ? 'Bye' : 'To be decided';
            return (
              <div key={side} className={`flex items-center gap-2.5 px-3 py-1.5 ${i === 0 ? 'border-b border-line' : 'pb-2'} ${lost ? 'text-muted' : 'text-ink'}`}>
                <EntryFace team={team} size={26} />
                <EntryName team={team} placeholder={placeholder} className={`flex-1 min-w-0 text-sm leading-tight ${team ? 'font-semibold' : ''} ${win === side ? 'font-extrabold' : ''}`} />
                {games.length > 0 && (
                  <span className="flex items-center gap-1 font-mono tabular-nums text-sm">
                    {games.map((g, gi) => {
                      const current = live && gi === games.length - 1 && !g.winner;
                      const mine = side === 'home' ? g.home : g.away;
                      const wonGame = g.winner === side;
                      return (
                        <span
                          key={gi}
                          className={`inline-grid place-items-center min-w-[26px] h-6 px-1 rounded-[3px] ${current ? 'bg-accent text-accent-ink font-bold' : wonGame ? 'font-bold text-ink' : 'text-muted'}`}
                        >
                          {mine}
                        </span>
                      );
                    })}
                  </span>
                )}
                {!games.length && done && !bye && <span className="font-mono font-bold tabular-nums">{side === 'home' ? match.home_score : match.away_score}</span>}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
  const linked = (
    <Link to={path(`/matches/${match.id}`)} className="block" aria-label={`${sides[0].team?.name ?? 'TBD'} v ${sides[1].team?.name ?? (bye ? 'bye' : 'TBD')}`}>
      {body}
    </Link>
  );
  if (!aside) return linked;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2" data-testid="fixture-row">
      {linked}
      {aside}
    </div>
  );
};

/** The category of a match from the settings. */
export const matchCategory = (settings: BadmintonSettings, m: Pick<Match, 'category'>) => categoryOf(settings, m.category);
