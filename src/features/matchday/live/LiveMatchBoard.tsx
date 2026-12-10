import React from 'react';
import { motion } from 'motion/react';
import type { LiveMatch, MatchEventRecord } from '@/lib/matchday/contract';
import type { LiveMatchBoardProps } from '@/lib/tournament/format/contract';
import { LineupPitch } from '@/features/matchday/lineup/LineupPitch';
import { Crest, boardAttrs, type TeamsById } from '@/features/tournament/live/visuals/shared';
import { useBoardCrest } from '@/features/tournament/live/visuals/DrawBoard';
import '@/features/auction/rounds/rounds.css';
import '@/features/tournament/live/visuals/tournament.css';
import './live.css';
import { eventMinuteLabel } from './clock';
import { EVENT_TITLE, isScoring, kickoffTitle, matchEventKey, onTimeline, scoreAfter, scorersOf, sortedEvents, stageLabel, type PlayersById } from './model';
import { EventIcon, LiveClock, ScoreNums } from './parts';
import { matchStats } from '@/features/matchday/lineup/stats';
import { CaptainBadge } from '@/components/ui/CaptainBadge';

const nameOf = (players: PlayersById, id: string | null | undefined) => (id ? players[id]?.name ?? null : null);

/** One timeline row's words: the title and the people. */
function eventWords(e: MatchEventRecord, players: PlayersById): { title: string; who: string | null; sub: string | null } {
  const p = nameOf(players, e.player_id);
  switch (e.kind) {
    case 'kickoff':
      return { title: kickoffTitle(e.period), who: null, sub: null };
    case 'substitution':
      return { title: EVENT_TITLE.substitution, who: nameOf(players, e.player_in_id), sub: p ? `off: ${p}` : null };
    case 'goal':
      return { title: EVENT_TITLE.goal, who: p, sub: e.assist_player_id ? `assist: ${nameOf(players, e.assist_player_id) ?? ''}` : null };
    case 'shootout_kick':
      return { title: e.data?.scored === true ? 'Penalty scored' : 'Penalty missed', who: p, sub: null };
    case 'custom':
      return { title: e.note?.trim() || EVENT_TITLE.custom, who: p, sub: null };
    default:
      return { title: EVENT_TITLE[e.kind] ?? e.kind, who: p, sub: e.note?.trim() || null };
  }
}

/** The event timeline, newest on top. */
export const Timeline: React.FC<{
  m: LiveMatch;
  teamsById: TeamsById;
  players: PlayersById;
  crest: number;
  limit?: number;
  freshEventKey?: string | null;
  myTeamId?: string | null;
}> = ({ m, teamsById, players, crest, limit, freshEventKey, myTeamId }) => {
  const list = sortedEvents(m).filter(onTimeline).reverse();
  const shown = limit ? list.slice(0, limit) : list;
  if (!shown.length)
    return (
      <div className="lm-tl-empty rd-label" data-fallback={m.events.length === 0 ? '' : undefined}>
        {m.status === 'scheduled' ? 'Kick-off soon' : 'Match events appear here'}
      </div>
    );
  return (
    <ol className="lm-tl">
      {shown.map(e => {
        const w = eventWords(e, players);
        const team = e.team_id ? teamsById[e.team_id] : null;
        const s = isScoring(e) ? scoreAfter(m, e) : null;
        const side = e.team_id === m.home_team_id ? 'home' : e.team_id === m.away_team_id ? 'away' : 'none';
        const k = matchEventKey(e);
        return (
          <li
            key={e.id}
            className="lm-ev"
            data-kind={e.kind}
            data-side={side}
            data-fresh={k === freshEventKey ? '' : undefined}
            data-mine={myTeamId && e.team_id === myTeamId ? '' : undefined}
          >
            <span className="lm-ev-min rd-display">{eventMinuteLabel(e.minute, e.data, e.period)}</span>
            <EventIcon kind={e.kind} scored={e.data?.scored === true} />
            <span className="lm-ev-body">
              <b className="lm-ev-title">{w.title}</b>
              {w.who && (
                <span className="lm-ev-who">
                  {w.who}
                  {e.player_id && players[e.player_id]?.is_captain && <CaptainBadge size={14} className="ml-1" />}
                </span>
              )}
              {w.sub && <small className="lm-ev-sub">{w.sub}</small>}
            </span>
            {s ? (
              <span className="lm-ev-score rd-display">
                {s.home}–{s.away}
              </span>
            ) : (
              <span />
            )}
            <span className="lm-ev-crest">{team ? <Crest team={team} size={crest} /> : null}</span>
          </li>
        );
      })}
    </ol>
  );
};

/** Big scoreboard: crests bare, names, the score, pens, the clock and the scorers. */
export const Scoreboard: React.FC<{ m: LiveMatch; teamsById: TeamsById; players: PlayersById; crest: number; compact?: boolean; myTeamId?: string | null }> = ({
  m,
  teamsById,
  players,
  crest,
  compact,
  myTeamId,
}) => {
  const home = m.home_team_id ? teamsById[m.home_team_id] : null;
  const away = m.away_team_id ? teamsById[m.away_team_id] : null;
  const scorers = compact ? null : scorersOf(m, players);
  const pens = m.home_pens != null && m.away_pens != null;
  return (
    <div className="lm-score" data-compact={compact ? '' : undefined} data-status={m.status}>
      <div className="lm-team" data-side="home" data-mine={myTeamId && m.home_team_id === myTeamId ? '' : undefined}>
        <span className="lm-team-crest">{home && <Crest team={home} size={crest} />}</span>
        <span className="lm-team-name rd-display">{home?.name ?? 'Home'}</span>
        {scorers && scorers.home.length > 0 && <span className="lm-scorers">{scorers.home.join(' · ')}</span>}
      </div>
      <div className="lm-center">
        <ScoreNums home={m.home_score} away={m.away_score} className="rd-display" />
        {pens && (
          <span className="lm-pens rd-label">
            {m.home_pens}–{m.away_pens} pens
          </span>
        )}
        <LiveClock m={m} className="rd-label" />
      </div>
      <div className="lm-team" data-side="away" data-mine={myTeamId && m.away_team_id === myTeamId ? '' : undefined}>
        <span className="lm-team-crest">{away && <Crest team={away} size={crest} />}</span>
        <span className="lm-team-name rd-display">{away?.name ?? 'Away'}</span>
        {scorers && scorers.away.length > 0 && <span className="lm-scorers">{scorers.away.join(' · ')}</span>}
      </div>
    </div>
  );
};

/** One side's lineup: the team's name and shape over its pitch (LineupPitch), the bench below. */
const Side: React.FC<{ m: LiveMatch; side: 'home' | 'away'; teamsById: TeamsById; players: PlayersById; variant: 'stage' | 'phone' }> = ({ m, side, teamsById, players, variant }) => {
  const teamId = side === 'home' ? m.home_team_id : m.away_team_id;
  const team = teamId ? teamsById[teamId] : null;
  const lineup = side === 'home' ? m.lineups?.home ?? null : m.lineups?.away ?? null;
  return (
    <section className="lm-side" data-side={side} aria-label={`${team?.name ?? side} lineup`}>
      <div className="lm-side-h">
        <span className="lm-side-name rd-display">{team?.name ?? (side === 'home' ? 'Home' : 'Away')}</span>
        {lineup?.shape && <span className="lm-side-shape rd-label">{lineup.shape}</span>}
      </div>
      <div className="lm-lineup" data-empty={lineup ? undefined : ''}>
        {lineup ? (
          <LineupPitch
            lineup={lineup}
            players={players}
            teamColor={team?.primary_color ?? null}
            variant={variant}
            showShape={false}
            stats={matchStats(m.events)}
            teamCaptainId={(team as { captain_player_id?: string | null } | null)?.captain_player_id ?? null}
          />
        ) : (
          <div className="lm-lineup-none rd-label">Lineup not set</div>
        )}
      </div>
    </section>
  );
};

/** A match on the split view: its scoreboard and its latest events. */
const MatchCard: React.FC<{ m: LiveMatch; props: LiveMatchBoardProps; crest: number; limit: number; mine: boolean }> = ({ m, props, crest, limit, mine }) => {
  const label = [stageLabel(m.code), m.venue].filter(Boolean).join(' · ');
  return (
    <article className="lm-card-m" data-mine={mine ? '' : undefined} data-status={m.status}>
      {label && <div className="lm-card-h rd-label">{label}</div>}
      <Scoreboard m={m} teamsById={props.teamsById} players={props.players} crest={crest} compact myTeamId={props.myTeamId} />
      <Timeline m={m} teamsById={props.teamsById} players={props.players} crest={Math.round(crest * 0.42)} limit={limit} freshEventKey={props.freshEventKey} myTeamId={props.myTeamId} />
    </article>
  );
};

/**
 * The live match board (shared design; themes may override: TournamentVisuals.LiveMatchBoard).
 * One match: the full board, its scoreboard (crests bare, names, score, period and the running clock),
 * both lineups (LineupPitch) flanking the event timeline (newest on top). Two or more (multi pitch):
 * a split view of match cards. Phone: one column, the viewer's match first, scrolls.
 */
export const SharedLiveMatchBoard: React.FC<LiveMatchBoardProps> = props => {
  const { variant, matches, teamsById, players, myTeamId, freshEventKey } = props;
  const big = useBoardCrest(variant, 0.11, 52);
  const small = useBoardCrest(variant, 0.032, 22);
  const one = matches.length === 1;
  const m = matches[0];
  if (!m) return null;
  const meta = [stageLabel(m.code), m.venue].filter(Boolean).join(' · ');
  const onAir = matches.filter(x => x.status === 'live' || x.status === 'half_time').length;

  return (
    <motion.div
      className="tv-board lm-board"
      {...boardAttrs(variant, 'live-match')}
      data-count={matches.length}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.35 }}
    >
      <header className="tv-top lm-top">
        <span className="rs-tag rd-display lm-tag">
          {onAir && <span className="tv-live-dot" aria-hidden />} {onAir ? 'Live' : 'Full time'}
        </span>
        {one ? (
          meta && <span className="tv-meta rd-label">{meta}</span>
        ) : (
          <span className="tv-meta rd-label">
            <b>{onAir}</b> {onAir === 1 ? 'match' : 'matches'} on now
          </span>
        )}
      </header>

      {one ? (
        <>
          <Scoreboard m={m} teamsById={teamsById} players={players} crest={variant === 'phone' ? 48 : big} myTeamId={myTeamId} />
          <div className="lm-main">
            <Side m={m} side="home" teamsById={teamsById} players={players} variant={variant} />
            <section className="lm-events" aria-label="Match events">
              <div className="tv-h rd-label">Match events</div>
              <Timeline m={m} teamsById={teamsById} players={players} crest={small} freshEventKey={freshEventKey} myTeamId={myTeamId} limit={variant === 'phone' ? 12 : undefined} />
            </section>
            <Side m={m} side="away" teamsById={teamsById} players={players} variant={variant} />
          </div>
        </>
      ) : (
        <div className="lm-split" style={{ '--cols': variant === 'phone' ? 1 : Math.min(2, matches.length) } as React.CSSProperties}>
          {matches.map((x, i) => (
            <MatchCard
              key={x.match_id}
              m={x}
              props={props}
              crest={variant === 'phone' ? (i === 0 ? 40 : 30) : Math.round(big * (matches.length > 2 ? 0.55 : 0.75))}
              limit={variant === 'phone' ? (i === 0 ? 5 : 2) : matches.length > 2 ? 3 : 7}
              mine={!!myTeamId && (x.home_team_id === myTeamId || x.away_team_id === myTeamId)}
            />
          ))}
        </div>
      )}
    </motion.div>
  );
};
