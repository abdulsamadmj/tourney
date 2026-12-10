import { BadmintonDrawsPage } from '@/features/badminton/BadmintonDraws';
import { featuresOf } from '@/lib/sport/sport';
import React, { useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useTournament } from '@/features/tournament/TournamentContext';
import { dataService } from '@/lib/supabase/dataService';
import type { StandingsRow, Team } from '@/types/database.types';
import { PageHeader } from '@/components/ui/PageHeader';
import { PageLoader } from '@/components/ui/Loader';
import { Panel } from '@/components/ui/Panel';
import { StandingsTable } from '@/components/ui/StandingsTable';
import { Stagger, Reveal } from '@/components/ui/Reveal';
import { useTournamentLive } from '@/features/tournament/live/useTournamentLive';
import { GroupStandings } from '@/features/tournament/bracket/GroupStandings';
import { Bracket } from '@/features/tournament/bracket/Bracket';
import { isKnockoutMatch } from '@/features/tournament/bracket/graph';
import { resolveFormat, tiebreakNote, type FormatMatch } from '@/features/tournament/bracket/labels';

/** Legacy rows (no live groups yet) split by their group name. */
function byGroupName(rows: StandingsRow[]): { name: string | null; rows: StandingsRow[] }[] {
  const names = [...new Set(rows.map(r => r.group_name))];
  return names.map(name => ({ name, rows: rows.filter(r => r.group_name === name) }));
}

/**
 * Standings: one table per group (qualifying places marked) and the knockout bracket from the match
 * graph; a league is one table. Before the group draw it says the groups are drawn live.
 */
/** StandingsPage of a football tournament (badminton: BadmintonDrawsPage). */
const FootballStandingsPage: React.FC = () => {
  const location = useLocation();
  const { tournament, settings, path } = useTournament();
  const inAdmin = location.pathname.startsWith(path('/admin'));
  const live = useTournamentLive(tournament.id);
  const format = resolveFormat(live, settings);
  const [legacy, setLegacy] = useState<StandingsRow[]>([]);
  const [matches, setMatches] = useState<FormatMatch[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    let unsubscribe: (() => void) | undefined;
    const load = async () => {
      const [standingsData, matchesData, teamsData] = await Promise.all([
        dataService.getStandings(tournament.id).catch(() => [] as StandingsRow[]),
        dataService.getMatches(tournament.id),
        dataService.getTeams(tournament.id),
      ]);
      if (!alive) return;
      setLegacy(standingsData);
      setMatches(matchesData as FormatMatch[]);
      setTeams(teamsData);
    };
    load()
      .then(() => {
        if (alive) unsubscribe = dataService.subscribeLiveMatches(tournament.id, () => void load().catch(() => undefined));
      })
      .catch(err => console.error('Failed to load standings', err))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
      unsubscribe?.();
    };
  }, [tournament.id]);

  const teamsById = useMemo(() => Object.fromEntries(teams.map(t => [t.id, t])), [teams]);

  if (loading) return <PageLoader label="Calculating table" />;

  const stage = live.flow?.stage ?? 'setup';
  const groupMatches = matches.filter(m => m.stage === 'group');
  const played = groupMatches.filter(m => m.status === 'completed').length;
  const hasKnockout = format.type !== 'league';
  const knockoutStarted = matches.some(isKnockoutMatch);
  const drawTies = live.flow?.draw_state?.kind === 'knockout_draw' ? live.flow.draw_state.ties : null;
  const note = tiebreakNote(format.tiebreakers);

  const eyebrow =
    stage === 'completed'
      ? 'Tournament complete'
      : format.type === 'league'
      ? `League · ${played} of ${groupMatches.length} played`
      : stage === 'knockout' || knockoutStarted
        ? 'Knockout stage'
        : groupMatches.length
          ? `Group stage · ${played} of ${groupMatches.length} played`
          : 'Groups are drawn live';

  const rules = (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 tf-label tabular-nums">
      <span>
        Win <span className="text-ink">{format.points.win}</span>
      </span>
      <span>
        Draw <span className="text-ink">{format.points.draw}</span>
      </span>
      <span>
        Loss <span className="text-ink">{format.points.loss}</span>
      </span>
      {format.type === 'groups_knockout' && <span>Top {format.advancePerGroup} advance</span>}
    </div>
  );

  // Tables: live groups (engine) first; else legacy rows (older tournaments); else "drawn live".
  let tables: React.ReactNode;
  if (format.type === 'league') {
    tables = live.groups.length ? (
      <GroupStandings groups={live.groups} standings={live.standings} teams={teams} format={format} stage={stage} />
    ) : (
      <Panel padded={false} title="League table" actions={<span className="tabular-nums">{legacy.length} clubs</span>}>
        <StandingsTable rows={legacy} teams={teams} advancing={1} />
        {note && <p className="px-4 py-3 border-t border-line text-xs text-muted">{note}</p>}
      </Panel>
    );
  } else if (format.type === 'knockout') {
    tables = null;
  } else if (live.groups.length) {
    tables = <GroupStandings groups={live.groups} standings={live.standings} teams={teams} format={format} stage={stage} />;
  } else if (groupMatches.length && legacy.length) {
    tables = (
      <div className={`grid grid-cols-1 gap-4 ${byGroupName(legacy).length > 1 ? 'lg:grid-cols-2' : ''}`}>
        {byGroupName(legacy).map(g => (
          <Panel key={g.name ?? 'all'} padded={false} title={g.name ? (/^group/i.test(g.name) ? g.name : `Group ${g.name}`) : 'Points table'}>
            <StandingsTable rows={g.rows} teams={teams} advancing={format.advancePerGroup} dense showGoals={false} />
          </Panel>
        ))}
      </div>
    );
  } else {
    tables = <GroupStandings groups={[]} standings={{}} teams={teams} format={format} stage={stage} />;
  }

  return (
    <div className="flex flex-col gap-8" data-testid="standings-page">
      {inAdmin ? <div className="flex justify-end">{rules}</div> : <PageHeader eyebrow={eyebrow} title="Standings" actions={rules} />}

      <Stagger className="flex flex-col gap-8">
        {tables && <Reveal>{tables}</Reveal>}

        {hasKnockout && (
          <Reveal>
            <Panel padded={false} title="Knockout bracket" actions={format.thirdPlace ? <span className="hidden sm:inline">with losers’ final</span> : undefined}>
              <Bracket matches={matches} format={format} drawTies={drawTies} teamsById={teamsById} />
            </Panel>
          </Reveal>
        )}
      </Stagger>
    </div>
  );
};

/** Sport switch (src/lib/sport): badminton tournaments get their own page. */
export const StandingsPage: React.FC = () => {
  const { tournament } = useTournament();
  return featuresOf(tournament).categories ? <BadmintonDrawsPage /> : <FootballStandingsPage />;
};
