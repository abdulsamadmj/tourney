import React, { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useTournamentPath } from '@/features/tournament/TournamentContext';
import { dataService } from '@/lib/supabase/dataService';
import type { StandingsRow, Match, TournamentSettings, Team } from '@/types/database.types';
import { PageHeader } from '@/components/ui/PageHeader';
import { PageLoader } from '@/components/ui/Loader';
import { Panel } from '@/components/ui/Panel';
import { Crest } from '@/components/ui/Crest';
import { Tag } from '@/components/ui/Badge';
import { StandingsTable } from '@/components/ui/StandingsTable';
import { Stagger, Reveal } from '@/components/ui/Reveal';
import { MatchStatusBadge } from '@/components/ui/Badge';

/** One bracket tie: two team lines with scores; the winner in ink, the loser muted. */
const Tie: React.FC<{ match: Match; homeFallback: string; awayFallback: string; big?: boolean }> = ({
  match,
  homeFallback,
  awayFallback,
  big,
}) => {
  const done = match.status === 'completed';
  const started = match.status !== 'scheduled';
  const lines = [
    { team: match.home_team, name: match.home_team?.name ?? homeFallback, score: match.home_score, id: match.home_team_id },
    { team: match.away_team, name: match.away_team?.name ?? awayFallback, score: match.away_score, id: match.away_team_id },
  ];
  return (
    <div className="flex flex-col">
      {lines.map((l, i) => {
        const lost = done && match.winner_team_id != null && match.winner_team_id !== l.id;
        return (
          <div
            key={i}
            className={`flex items-center gap-3 ${big ? 'py-3' : 'py-2'} ${i === 0 ? 'border-b border-line' : ''} ${
              lost ? 'text-muted' : 'text-ink'
            }`}
          >
            <Crest team={l.team} name={l.team?.name ?? ''} size={big ? 36 : 28} />
            <span className={`flex-1 min-w-0 truncate font-semibold ${big ? 'text-lg' : 'text-sm'}`}>{l.name}</span>
            <span className={`font-mono font-bold tabular-nums ${big ? 'text-2xl' : 'text-base'}`}>{started ? l.score : '-'}</span>
          </div>
        );
      })}
    </div>
  );
};

export const StandingsPage: React.FC = () => {
  const location = useLocation();
  const path = useTournamentPath();
  const inAdmin = location.pathname.startsWith(path('/admin'));
  const [standings, setStandings] = useState<StandingsRow[]>([]);
  const [matches, setMatches] = useState<Match[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [settings, setSettings] = useState<TournamentSettings | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchData = async () => {
      try {
        setLoading(true);
        const { tournament, settings: s } = await dataService.getTournament();
        setSettings(s);
        const [standingsData, matchesData, teamsData] = await Promise.all([
          dataService.getStandings(tournament.id),
          dataService.getMatches(tournament.id),
          dataService.getTeams(tournament.id),
        ]);
        setStandings(standingsData);
        setMatches(matchesData);
        setTeams(teamsData);
      } catch (err) {
        console.error('Failed to load standings', err);
      } finally {
        setLoading(false);
      }
    };
    fetchData();
  }, []);

  if (loading) return <PageLoader label="Calculating table" />;

  const semiFinals = matches.filter(m => m.stage === 'semi_final');
  const finalMatch = matches.find(m => m.stage === 'final');
  const advancing = settings?.teams_advancing_per_group ?? 2;
  const played = matches.filter(m => m.stage === 'group' && m.status === 'completed').length;
  const groupTotal = matches.filter(m => m.stage === 'group').length;

  const rules = (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 tf-label tabular-nums">
      <span>
        Win <span className="text-ink">{settings?.points_win ?? 3}</span>
      </span>
      <span>
        Draw <span className="text-ink">{settings?.points_draw ?? 1}</span>
      </span>
      <span>
        Loss <span className="text-ink">{settings?.points_loss ?? 0}</span>
      </span>
      <span>Top {advancing} advance</span>
    </div>
  );

  return (
    <div className="flex flex-col gap-8">
      {inAdmin ? (
        <div className="flex justify-end">{rules}</div>
      ) : (
        <PageHeader
          eyebrow={`Group stage · ${played} of ${groupTotal} played`}
          title="Standings"
          actions={rules}
        />
      )}

      <Stagger className="flex flex-col gap-8">
        <Reveal>
          <Panel padded={false} title="Points table" actions={<span className="tabular-nums">{standings.length} clubs</span>}>
            <StandingsTable rows={standings} teams={teams} advancing={advancing} />
            <p className="px-4 py-3 border-t border-line text-xs text-muted">
              {settings?.tie_breaker_rules?.length
                ? `Tie-breakers: ${settings.tie_breaker_rules.map(r => r.replace(/_/g, ' ')).join(', ')}. `
                : ''}
              The line marks the knockout places.
            </p>
          </Panel>
        </Reveal>

        {(semiFinals.length > 0 || finalMatch) && (
          <Reveal>
            <Panel padded={false} title="Knockout bracket" actions={<span className="hidden sm:inline">Single turf, sequential</span>}>
              <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_40px_minmax(0,1.15fr)] items-center gap-6 md:gap-0 p-4 sm:p-6">
                <div className="flex flex-col gap-5">
                  <span className="tf-label">Semi-finals</span>
                  {semiFinals.map((sf, i) => (
                    <div key={sf.id} className="border border-line bg-bg px-4 pt-2 pb-1">
                      <div className="flex items-center justify-between tf-label !text-[10px] pb-1">
                        <span className="tabular-nums">Match {sf.match_number}</span>
                        <MatchStatusBadge status={sf.status} minute={sf.current_minute} />
                      </div>
                      <Tie
                        match={sf}
                        homeFallback={i === 0 ? 'Group winner' : 'Group runner-up'}
                        awayFallback={i === 0 ? 'Group runner-up' : 'Group winner'}
                      />
                    </div>
                  ))}
                </div>

                {/* connector */}
                <div className="hidden md:flex h-full items-center" aria-hidden>
                  <div className="w-full h-[55%] border-y border-r border-line" />
                </div>

                <div className="flex flex-col gap-3">
                  <span className="tf-label text-ink">Final</span>
                  {finalMatch ? (
                    <div className="border-2 border-ink bg-bg px-5 pt-3 pb-2">
                      <div className="flex items-center justify-between tf-label !text-[10px] pb-1">
                        <span className="tabular-nums">
                          Match {finalMatch.match_number} · {finalMatch.venue}
                        </span>
                        <MatchStatusBadge status={finalMatch.status} minute={finalMatch.current_minute} />
                      </div>
                      <Tie match={finalMatch} homeFallback="Winner semi-final 1" awayFallback="Winner semi-final 2" big />
                      {finalMatch.status === 'completed' && finalMatch.winner_team && (
                        <div className="flex flex-wrap items-center gap-3 pt-3 mt-1 border-t border-line">
                          <Tag tone="accent" stamp>
                            Champions
                          </Tag>
                          <span className="flex items-center gap-3 min-w-0">
                            <Crest team={finalMatch.winner_team} size={40} />
                            <span className="tf-display text-[28px] [overflow-wrap:anywhere]">{finalMatch.winner_team.name}</span>
                          </span>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="border border-dashed border-line px-5 py-8 text-center text-sm text-muted">
                      The final is drawn once both semi-finals are set.
                    </div>
                  )}
                </div>
              </div>
            </Panel>
          </Reveal>
        )}
      </Stagger>
    </div>
  );
};
