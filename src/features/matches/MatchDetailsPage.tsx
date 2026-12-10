import { BadmintonMatchPage } from '@/features/badminton/BadmintonMatch';
import { featuresOf } from '@/lib/sport/sport';
import { useTournament } from '@/features/tournament/TournamentContext';
import React, { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useTournamentPath } from '@/features/tournament/TournamentContext';
import { ArrowLeft } from 'lucide-react';
import { dataService } from '@/lib/supabase/dataService';
import type { MatchEventType, Team, TeamMember } from '@/types/database.types';
import { Scoreboard, kickoffLabel, stageLabel } from '@/components/ui/Scoreboard';
import { Panel } from '@/components/ui/Panel';
import { Crest } from '@/components/ui/Crest';
import { Tag, PositionBadge, type TagTone } from '@/components/ui/Badge';
import { PageLoader } from '@/components/ui/Loader';
import { Stagger, Reveal } from '@/components/ui/Reveal';
import { codeTitle, pensLabel, sideName, type FormatMatch } from '@/features/tournament/bracket/labels';
import { outcomeLine } from '@/features/tournament/bracket/results';
import { MatchLineupsSection } from '@/features/matchday/lineup/MatchLineupsSection';
import { EVENT_LABELS } from '@/lib/matchday/events';


/** Tags of the common kinds; every other kind (referee console, 0017) uses EVENT_LABELS. */
const EVENT_LABEL: Partial<Record<MatchEventType, { label: string; tone: TagTone }>> = {
  goal: { label: 'Goal', tone: 'ink' },
  penalty_goal: { label: 'Penalty', tone: 'ink' },
  own_goal: { label: 'Own goal', tone: 'bad' },
  yellow_card: { label: 'Yellow', tone: 'warn' },
  red_card: { label: 'Red', tone: 'bad' },
  substitution: { label: 'Sub', tone: 'muted' },
  second_yellow: { label: 'Second yellow', tone: 'bad' },
  penalty_miss: { label: 'Pen missed', tone: 'muted' },
};

const Roster: React.FC<{ team?: Team; members: TeamMember[]; placeholder: string }> = ({ team, members, placeholder }) => (
  <Panel
    padded={false}
    slab={team?.primary_color}
    title={
      <span className="flex items-center gap-2.5 normal-case tracking-normal">
        {team && <Crest team={team} size={22} />}
        <span className="font-body font-semibold text-[13px] truncate">{team?.name ?? placeholder}</span>
      </span>
    }
    actions={<span className="tabular-nums">{members.length} players</span>}
  >
    {members.length ? (
      <ul className="divide-y divide-line">
        {members.map(m => (
          <li key={m.id} className="flex items-center gap-3 px-4 py-2.5 min-w-0">
            <span className="w-7 font-mono text-xs text-muted tabular-nums">
              {m.jersey_number ?? m.player?.player_number ?? '-'}
            </span>
            <span className="flex-1 min-w-0 truncate text-sm font-medium text-ink">{m.player?.full_name ?? 'Unknown'}</span>
            {m.player && <PositionBadge position={m.player.position} />}
          </li>
        ))}
      </ul>
    ) : (
      <p className="px-4 py-8 text-sm text-muted text-center">{team ? 'Squad not announced yet.' : 'Decided by an earlier match.'}</p>
    )}
  </Panel>
);

/** MatchDetailsPage of a football tournament (badminton: BadmintonMatchPage). */
const FootballMatchDetailsPage: React.FC = () => {
  const path = useTournamentPath();
  const { matchId } = useParams<{ matchId: string }>();
  const [match, setMatch] = useState<FormatMatch | null>(null);
  const [all, setAll] = useState<FormatMatch[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!matchId) return;
    let alive = true;
    let unsubscribe: (() => void) | undefined;
    const loadMatch = async () => {
      const { tournament } = await dataService.getTournament();
      const [matches, teamsData] = await Promise.all([
        dataService.getMatches(tournament.id),
        dataService.getTeams(tournament.id),
      ]);
      if (alive) {
        setMatch((matches.find(m => m.id === matchId) as FormatMatch | undefined) ?? null);
        setAll(matches as FormatMatch[]);
        setTeams(teamsData);
      }
      return tournament.id;
    };
    setLoading(true);
    loadMatch()
      .then(id => {
        if (alive) unsubscribe = dataService.subscribeLiveMatches(id, () => void loadMatch().catch(() => undefined));
      })
      .catch(err => console.error('Failed to load match', err))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
      unsubscribe?.();
    };
  }, [matchId]);

  if (loading) return <PageLoader label="Loading match" />;

  if (!match) {
    return (
      <div className="py-24 flex flex-col items-center gap-4 text-center">
        <p className="tf-display text-[32px]">Match not found</p>
        <Link to={path('/fixtures')} className="tf-btn tf-btn-sm">
          <ArrowLeft /> Fixtures
        </Link>
      </div>
    );
  }

  // Match rows may not embed squads; fall back to the teams list.
  const squadOf = (team?: Team, id?: string | null) =>
    team?.members?.length ? team.members : teams.find(t => t.id === id)?.members ?? [];
  const homeSquad = squadOf(match.home_team, match.home_team_id);
  const awaySquad = squadOf(match.away_team, match.away_team_id);
  const events = [...(match.events ?? [])].sort((a, b) => a.minute - b.minute);
  const outcome = outcomeLine(match, all);
  const pens = pensLabel(match);

  return (
    <Stagger className="flex flex-col gap-6 lg:gap-8">
      <Reveal className="flex items-center justify-between gap-4 flex-wrap">
        <Link to={path('/fixtures')} className="tf-btn tf-btn-quiet tf-btn-sm -ml-3">
          <ArrowLeft /> Fixtures
        </Link>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 tf-label tabular-nums">
          <span className="text-ink">{codeTitle(match.code) ?? stageLabel(match.stage)}</span>
          <span>{match.code ?? `Match ${match.match_number}`}</span>
          <span>{match.venue}</span>
          <span>Kick-off {kickoffLabel(match)}</span>
        </div>
      </Reveal>

      <Reveal>
        <section className="tf-panel p-4 sm:p-6 lg:p-8">
          <Scoreboard match={match} size="hero" showLink={false} />
          {(outcome || pens) && (
            <p className="mt-4 border-t border-line pt-3 text-sm text-ink" data-testid="match-outcome">
              {outcome ?? pens}
            </p>
          )}
        </section>
      </Reveal>

      <MatchLineupsSection match={match} teams={teams} />

      <Reveal className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <Panel
          className="lg:col-span-5"
          padded={false}
          title="Timeline"
          actions={<span className="tabular-nums">{events.length} events</span>}
        >
          {events.length ? (
            <ol className="divide-y divide-line">
              {events.map(e => {
                const home = e.team_id === match.home_team_id;
                const kind = EVENT_LABEL[e.event_type] ?? { label: EVENT_LABELS[e.event_type] ?? e.event_type, tone: 'muted' as TagTone };
                const neutral = !e.team_id;
                return (
                  <li key={e.id} className="grid grid-cols-[48px_minmax(0,1fr)_auto] items-center gap-3 px-4 py-3">
                    <span className="font-mono font-bold text-ink tabular-nums text-lg leading-none">{e.minute}'</span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Tag tone={kind.tone}>{kind.label}</Tag>
                        <span className="text-sm font-semibold text-ink truncate">
                          {e.player?.full_name ?? e.team?.name ?? (neutral ? (e.note ?? '') : home ? match.home_team?.name : match.away_team?.name)}
                        </span>
                      </div>
                      {(e.description || e.assist_player) && (
                        <p className="text-xs text-muted mt-1 truncate">
                          {[e.assist_player ? `Assist ${e.assist_player.full_name}` : null, e.description].filter(Boolean).join(' · ')}
                        </p>
                      )}
                    </div>
                    {neutral ? (
                      <span />
                    ) : (
                      <Crest
                        team={e.team ?? (home ? match.home_team : match.away_team)}
                        size={24}
                        title={e.team?.name ?? (home ? match.home_team?.name : match.away_team?.name)}
                      />
                    )}
                  </li>
                );
              })}
            </ol>
          ) : (
            <p className="px-4 py-10 text-sm text-muted text-center">
              {match.status === 'scheduled' ? 'Events appear here once the match kicks off.' : 'No events recorded.'}
            </p>
          )}
        </Panel>

        <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-6">
          <Roster team={match.home_team} members={homeSquad} placeholder={sideName(match, 'home')} />
          <Roster team={match.away_team} members={awaySquad} placeholder={sideName(match, 'away')} />
        </div>
      </Reveal>
    </Stagger>
  );
};

/** Sport switch (src/lib/sport): badminton tournaments get their own page. */
export const MatchDetailsPage: React.FC = () => {
  const { tournament } = useTournament();
  return featuresOf(tournament).categories ? <BadmintonMatchPage /> : <FootballMatchDetailsPage />;
};
