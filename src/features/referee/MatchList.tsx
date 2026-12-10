import React from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { Crest } from '@/components/ui/Crest';
import type { LiveMatch } from '@/lib/matchday/contract';
import type { BoardTeam } from '@/lib/matchday/refereeTypes';
import { useMatchClock } from '@/lib/matchday/useLiveMatches';
import { categoryOf, currentGame, currentGameNumber, type BadmintonSettings } from '@/lib/sport/badminton';
import { badmintonRoundName, kickoff, periodLabel, stageName } from './labels';

/** Live, next (the next three kick-offs), later, done (latest first). */
export function groupMatches(matches: readonly LiveMatch[]) {
  const time = (m: LiveMatch) => (m.scheduled_at ? Date.parse(m.scheduled_at) || 0 : Number.MAX_SAFE_INTEGER);
  const live = matches.filter(m => m.status === 'live' || m.status === 'half_time');
  const upcoming = matches.filter(m => m.status === 'scheduled').sort((a, b) => time(a) - time(b) || (a.match_number ?? 0) - (b.match_number ?? 0));
  const done = matches.filter(m => m.status === 'completed').sort((a, b) => (b.ended_at ?? '').localeCompare(a.ended_at ?? '') || (b.match_number ?? 0) - (a.match_number ?? 0));
  return { live, next: upcoming.slice(0, 3), later: upcoming.slice(3), done };
}

/** A badminton match: category and round, court, games won and the current game's points. */
const BadmintonRow: React.FC<{ m: LiveMatch; teams: Map<string, BoardTeam>; to: string; settings: BadmintonSettings; all: LiveMatch[] }> = ({ m, teams, to, settings, all }) => {
  const s = m.badminton ?? null;
  const game = s ? currentGame(s) : null;
  const playing = m.status === 'live' && !!s && !s.winner;
  const bye = !!m.home_team_id && !m.away_team_id;
  const side = (id: string | null, games: number, points: number | null) => {
    const t = id ? teams.get(id) : undefined;
    return (
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 min-w-0">
          <Crest name={t?.name ?? 'TBD'} primary={t?.primary_color} secondary={t?.secondary_color} logo={t?.logo_url ?? undefined} size={24} />
          <span className="truncate text-ink font-medium">{t?.name ?? (bye ? 'Bye' : 'To be decided')}</span>
        </span>
        {m.status !== 'scheduled' && !bye && (
          <span className="flex items-baseline gap-2 font-mono tabular-nums">
            {playing && points !== null && <span className="text-accent font-bold text-lg">{points}</span>}
            <span className="font-bold text-ink text-lg">{games}</span>
          </span>
        )}
      </div>
    );
  };
  const cat = categoryOf(settings, m.category)?.name ?? m.category;
  const state = bye ? 'Bye' : m.status === 'scheduled' ? kickoff(m.scheduled_at) : playing ? `Game ${currentGameNumber(s!)}` : m.status === 'completed' ? 'Finished' : 'Live';
  return (
    <Link to={to} className="flex items-center gap-3 min-h-[76px] px-3 py-2.5 rounded-[14px] bg-surface border border-line active:scale-[0.995]" data-testid="ref-match-row" data-status={m.status} data-category={m.category ?? ''}>
      <div className="flex-1 min-w-0 space-y-1.5">
        {side(m.home_team_id, m.home_score, game?.home ?? null)}
        {side(m.away_team_id, m.away_score, game?.away ?? null)}
        <p className="text-[11px] text-muted font-mono uppercase tracking-wider truncate">
          {[cat, badmintonRoundName(m, all), state, m.venue, m.code].filter(Boolean).join(' · ')}
        </p>
      </div>
      <ChevronRight className="w-5 h-5 text-muted shrink-0" />
    </Link>
  );
};

const Row: React.FC<{ m: LiveMatch; teams: Map<string, BoardTeam>; to: string }> = ({ m, teams, to }) => {
  const reading = useMatchClock(m.status === 'live' ? m.clock : null);
  const side = (id: string | null) => {
    const t = id ? teams.get(id) : undefined;
    return (
      <span className="flex items-center gap-2 min-w-0">
        <Crest name={t?.name ?? 'TBD'} primary={t?.primary_color} secondary={t?.secondary_color} logo={t?.logo_url ?? undefined} size={24} />
        <span className="truncate text-ink font-medium">{t?.name ?? 'To be decided'}</span>
      </span>
    );
  };
  const started = m.status !== 'scheduled';
  return (
    <Link to={to} className="flex items-center gap-3 min-h-[76px] px-3 py-2.5 rounded-[14px] bg-surface border border-line active:scale-[0.995]" data-testid="ref-match-row" data-status={m.status}>
      <div className="flex-1 min-w-0 space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          {side(m.home_team_id)}
          {started && <span className="font-mono tabular-nums font-bold text-ink text-lg">{m.home_score}</span>}
        </div>
        <div className="flex items-center justify-between gap-2">
          {side(m.away_team_id)}
          {started && <span className="font-mono tabular-nums font-bold text-ink text-lg">{m.away_score}</span>}
        </div>
        <p className="text-[11px] text-muted font-mono uppercase tracking-wider truncate">
          {[m.code, stageName(m.stage), m.status === 'scheduled' ? kickoff(m.scheduled_at) : periodLabel(m), m.status === 'live' ? reading?.minuteText : null, m.venue]
            .filter(Boolean)
            .join(' · ')}
          {m.home_pens !== null && m.away_pens !== null ? ` · pens ${m.home_pens}–${m.away_pens}` : ''}
        </p>
      </div>
      <ChevronRight className="w-5 h-5 text-muted shrink-0" />
    </Link>
  );
};

export const MatchList: React.FC<{ matches: LiveMatch[]; teams: Map<string, BoardTeam>; pathTo: (matchId: string) => string; badminton?: BadmintonSettings | null }> = ({
  matches,
  teams,
  pathTo,
  badminton,
}) => {
  // Badminton byes (an entry through without playing) are not matches to run.
  const g = groupMatches(badminton ? matches.filter(m => !(m.home_team_id && !m.away_team_id && m.status === 'completed')) : matches);
  const section = (title: string, list: LiveMatch[], id: string, tone?: string) =>
    list.length ? (
      <section className="space-y-2" data-testid={`ref-list-${id}`}>
        <h2 className={`tf-label flex items-center gap-2 ${tone ?? ''}`}>
          {id === 'live' && <span className="w-2 h-2 rounded-full bg-bad animate-pulse" />}
          {title}
        </h2>
        {list.map(m =>
          badminton ? (
            <BadmintonRow key={m.match_id} m={m} teams={teams} to={pathTo(m.match_id)} settings={badminton} all={matches} />
          ) : (
            <Row key={m.match_id} m={m} teams={teams} to={pathTo(m.match_id)} />
          ),
        )}
      </section>
    ) : null;
  if (!matches.length) return <p className="text-center text-muted py-16">No fixtures yet. They appear here once the organisers make them.</p>;
  return (
    <div className="space-y-6">
      {section('Live now', g.live, 'live', 'text-bad')}
      {section('Next up', g.next, 'next')}
      {section('Later', g.later, 'later')}
      {section('Finished', g.done, 'done')}
    </div>
  );
};
