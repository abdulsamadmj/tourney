/**
 * A badminton match (public /matches/:id): category, round, court and time; both entries (players'
 * photos) with the games won; the points of every game (the one being played live, with the server
 * and game / match point); what happened (start, each game won, the result); the players.
 */
import React from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { PageLoader } from '@/components/ui/Loader';
import { Panel } from '@/components/ui/Panel';
import { PlayerPhoto } from '@/components/ui/PlayerCard';
import { LiveIndicator, Tag } from '@/components/ui/Badge';
import { useTournament } from '@/features/tournament/TournamentContext';
import { fixtureDay } from '@/features/tournament/bracket/fixtures';
import { gamesWon, isGameEvent, pressure, server, type BadmintonGameEventData } from '@/lib/sport/badminton';
import { isBye } from '@/lib/sport/badmintonDraw';
import { time12 } from '@/lib/clock12';
import type { Match, MatchEvent, Team } from '@/types/database.types';
import { EntryFace, EntryName, entryPlayers, matchCategory, scoreOfMatch, settingsOf, timeOf, useBadmintonData, useRoundLabels, winnerSideOf } from './shared';
import { rulesText } from './BadmintonDraws';

const sideTeam = (m: Match, side: 'home' | 'away', teamById: Map<string, Team>) => {
  const id = side === 'home' ? m.home_team_id : m.away_team_id;
  return (side === 'home' ? m.home_team : m.away_team) ?? (id ? teamById.get(id) : undefined) ?? null;
};

/** The events worth listing: start, each game, the result, and notes. */
function storyOf(m: Match, names: { home: string; away: string }): { id: string; at: string | null; tag: string; text: string }[] {
  const events = [...(m.events ?? [])].sort((a, b) => (a.created_at ?? '').localeCompare(b.created_at ?? ''));
  const out: { id: string; at: string | null; tag: string; text: string }[] = [];
  for (const e of events as (MatchEvent & { kind?: string })[]) {
    const kind = (e.event_type as string) ?? e.kind;
    if (isGameEvent({ kind, data: e.data ?? null })) {
      const d = e.data as unknown as BadmintonGameEventData;
      out.push({ id: e.id, at: e.created_at, tag: d.match ? 'Match' : `Game ${d.game}`, text: `${names[d.winner]} win${d.match ? ' the match' : ` game ${d.game}`}, ${Math.max(d.home, d.away)}-${Math.min(d.home, d.away)}` });
    } else if (kind === 'kickoff') out.push({ id: e.id, at: e.created_at, tag: 'Start', text: 'The match starts' });
    else if (kind === 'full_time') out.push({ id: e.id, at: e.created_at, tag: 'Result', text: e.note || e.description || 'The match is over' });
    else if (e.note || e.description) out.push({ id: e.id, at: e.created_at, tag: 'Note', text: (e.note || e.description)! });
  }
  return out;
}

export const BadmintonMatchPage: React.FC = () => {
  const { matchId = '' } = useParams<{ matchId: string }>();
  const { tournament, settings, path } = useTournament();
  const b = settingsOf(settings);
  const data = useBadmintonData(tournament.id);
  const labelOf = useRoundLabels(data.matches);
  if (data.loading) return <PageLoader label="Loading match" />;
  const match = data.matches.find(m => m.id === matchId);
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
  const category = matchCategory(b, match);
  const score = scoreOfMatch(match);
  const home = sideTeam(match, 'home', data.teamById);
  const away = sideTeam(match, 'away', data.teamById);
  const live = match.status === 'live';
  const done = match.status === 'completed';
  const win = done ? winnerSideOf(match) : null;
  const won = score ? gamesWon(score) : { home: match.home_score, away: match.away_score };
  const serving = live && score ? server(score) : null;
  const press = live && score ? pressure(score) : null;
  const games = (score?.games ?? []).filter((g, i, all) => g.home || g.away || (live && i === all.length - 1));
  const names = { home: home?.name ?? 'Home', away: away?.name ?? 'Away' };
  const story = storyOf(match, names);
  const bye = isBye(match);

  const side = (s: 'home' | 'away', team: Team | null) => (
    <div className={`min-w-0 flex flex-col items-center gap-2 text-center ${win && win !== s ? 'opacity-60' : ''}`}>
      <EntryFace team={team} size={56} />
      <EntryName team={team} placeholder={bye ? 'Bye' : 'To be decided'} className="tf-display text-[18px] sm:text-[28px] leading-[1.05] [overflow-wrap:anywhere]" />
      <span className="h-5 flex items-center gap-2">
        {serving === s && <Tag tone="accent">Serving</Tag>}
        {press?.side === s && <Tag tone="warn">{press.kind === 'match_point' ? 'Match point' : 'Game point'}</Tag>}
        {win === s && <Tag tone="good">Winner</Tag>}
      </span>
    </div>
  );

  return (
    <div className="flex flex-col gap-6 lg:gap-8" data-testid="badminton-match-page">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <Link to={path('/fixtures')} className="tf-btn tf-btn-quiet tf-btn-sm -ml-3">
          <ArrowLeft /> Fixtures
        </Link>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 tf-label tabular-nums">
          {category && <span className="text-ink">{category.name}</span>}
          <span>{labelOf(match)}</span>
          {match.code && <span>{match.code}</span>}
          {match.venue && <span>{match.venue}</span>}
          {match.scheduled_at && (
            <span>
              {fixtureDay(match.scheduled_at)} · {timeOf(match)}
            </span>
          )}
        </div>
      </div>

      <section className="tf-panel p-4 sm:p-6 lg:p-8 flex flex-col gap-5" aria-label="Score">
        <div className="flex items-center justify-between gap-3 tf-label">
          <span>{live ? <LiveIndicator label="Live" /> : done ? (bye ? 'Bye' : 'Final') : 'Scheduled'}</span>
          {category && <span className="normal-case tracking-normal">{rulesText(category)}</span>}
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 sm:gap-6">
          {side('home', home)}
          <div className={`flex items-center gap-2 px-3 sm:px-5 py-2 sm:py-3 tabular-nums ${live ? 'bg-accent text-accent-ink' : match.status === 'scheduled' ? 'bg-surface-2 text-ink' : 'bg-ink text-bg'}`} style={{ clipPath: 'var(--tf-plate)' }}>
            {match.status === 'scheduled' ? (
              <span className="font-mono font-bold text-lg sm:text-2xl">{timeOf(match)}</span>
            ) : (
              <span className="font-display font-extrabold text-[40px] sm:text-[72px] leading-none">
                {won.home}
                <span className="opacity-50 font-normal mx-1">-</span>
                {won.away}
              </span>
            )}
          </div>
          {side('away', away)}
        </div>

        {games.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm tabular-nums" data-testid="badminton-games">
              <thead>
                <tr className="tf-label !text-[10px] text-left">
                  <th className="py-1.5 pr-2 font-normal">Game</th>
                  {games.map((_, i) => (
                    <th key={i} className="py-1.5 px-2 text-center font-normal">
                      {i + 1}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(['home', 'away'] as const).map(s => (
                  <tr key={s} className="border-t border-line">
                    <td className="py-2 pr-2 font-semibold text-ink truncate max-w-[40vw]">{names[s]}</td>
                    {games.map((g, i) => {
                      const current = live && !g.winner && i === games.length - 1;
                      return (
                        <td key={i} className={`py-2 px-2 text-center font-mono text-base ${current ? 'text-accent font-extrabold' : g.winner === s ? 'font-extrabold text-ink' : 'text-muted'}`}>
                          {s === 'home' ? g.home : g.away}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <Panel className="lg:col-span-5" padded={false} title="Match" actions={<span className="tabular-nums">{story.length}</span>}>
          {story.length ? (
            <ol className="divide-y divide-line">
              {story.map(s => (
                <li key={s.id} className="grid grid-cols-[72px_minmax(0,1fr)] items-center gap-3 px-4 py-3">
                  <span className="font-mono text-xs text-muted tabular-nums">{s.at ? time12(new Date(s.at)) : ''}</span>
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Tag tone={s.tag === 'Result' || s.tag === 'Match' ? 'ink' : 'muted'}>{s.tag}</Tag>
                    <span className="text-sm text-ink truncate">{s.text}</span>
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="px-4 py-10 text-sm text-muted text-center">{match.status === 'scheduled' ? 'The games appear here once the match starts.' : 'Nothing recorded.'}</p>
          )}
        </Panel>
        <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-6">
          {([home, away] as const).map((team, i) => (
            <Panel key={i} padded={false} slab={team?.primary_color} title={team?.name ?? (bye && i === 1 ? 'Bye' : 'To be decided')}>
              {entryPlayers(team).length ? (
                <ul className="divide-y divide-line">
                  {entryPlayers(team).map(p => (
                    <li key={p.id}>
                      <Link to={path(`/players/${p.id}`)} className="flex items-center gap-3 px-4 py-2.5 hover:bg-surface-2 transition-colors">
                        <PlayerPhoto player={p} fill={team?.primary_color} fullColor className="w-9 h-9 rounded-full shrink-0" />
                        <span className="text-sm font-semibold text-ink truncate">{p.full_name}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="px-4 py-8 text-sm text-muted text-center">{team ? 'No players listed.' : 'Decided by an earlier match.'}</p>
              )}
            </Panel>
          ))}
        </div>
      </div>
    </div>
  );
};
