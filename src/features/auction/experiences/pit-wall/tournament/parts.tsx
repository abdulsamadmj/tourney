import React from 'react';
import { asTeam, type TeamLike } from '@/features/tournament/live/visuals/shared';
import { kickOff, matchWinner, slotText, tieName, type BoardMatch } from '@/features/tournament/live/visuals/model';
import type { TeamsById } from '@/features/tournament/live/visuals/shared';
import { Chip, fillOf, glue } from '../shared';

/** The theme's crest chip for a dashboard team (missing colours fall back, see asTeam): logo bare, else the monogram chip. */
export const TChip: React.FC<{ team: TeamLike | null | undefined; className?: string; style?: React.CSSProperties }> = ({ team, ...rest }) => (
  <Chip team={team ? asTeam(team) : null} {...rest} />
);

/** Flat team fill on carbon for a dashboard team. */
export const fillT = (t: TeamLike | null | undefined) => fillOf(t ? asTeam(t) : null);

/** Team-primary tick colour (the 6px bar at a row's left edge). */
export const tickOf = (t: TeamLike | null | undefined) => (t ? t.primary_color || fillT(t) : 'var(--line)');

/** Board header strip: wordmark, live state, counters, and an optional white call cell on the right. */
export const BoardHead: React.FC<{
  title: string;
  live?: string | null;
  done?: string | null;
  stats?: { k: string; v: string; of?: string }[];
  call?: { k: string; v: string } | null;
}> = ({ title, live, done, stats = [], call }) => (
  <div className="pwr-cell pwr-head pwt-bhead" style={{ '--i': 0 } as React.CSSProperties}>
    <div className="pwr-in">
      <span className="pwr-wordmark">{title}</span>
      {(live || done) && (
        <span className="pw-live">
          <span className="pw-live-dot" data-on={live ? '' : undefined} data-off={live ? undefined : ''} />
          <span className="pw-label" style={{ color: 'var(--ink)' }}>
            {live ?? done}
          </span>
        </span>
      )}
      <span className="pwr-sp" />
      {stats.map(s => (
        <span className="pwr-head-stat" key={s.k}>
          <span className="pw-label">{s.k}</span>
          <b>
            {s.v}
            {s.of && <small>/{s.of}</small>}
          </b>
        </span>
      ))}
      {call && (
        <span className="pwt-bcall" data-testid="draw-next">
          <span className="pw-label">{call.k}</span>
          <b>{call.v}</b>
        </span>
      )}
    </div>
  </div>
);

/**
 * The crest box of a row: carries `data-slot-crest` (the draw reveal's crest lands in it) and keeps
 * its size when empty. The logo inside is bare (Chip / [data-badge]).
 */
export const CrestBox: React.FC<{ team: TeamLike | null | undefined }> = ({ team }) => (
  <span className="pwt-crest" data-slot-crest="">
    {team && <TChip team={team} />}
  </span>
);

/** One match on a timing line: kick-off · pitch, home v away, the score (and pens). */
export const MatchRow: React.FC<{ m: BoardMatch; teamsById: TeamsById; myTeamId?: string | null; big?: boolean }> = ({ m, teamsById, myTeamId, big }) => {
  const home = m.home_team_id ? teamsById[m.home_team_id] : null;
  const away = m.away_team_id ? teamsById[m.away_team_id] : null;
  const played = m.status === 'live' || m.status === 'completed';
  const win = matchWinner(m);
  const pens = m.home_pens != null && m.away_pens != null;
  const code = m.code && !/^(G|L)-/.test(m.code) ? tieName(m.code) : null;
  const meta = [m.status === 'live' ? 'Live' : m.status === 'completed' ? 'FT' : kickOff(m.scheduled_at), m.venue, code].filter(Boolean).join(' · ');
  const mine = Boolean(myTeamId && (m.home_team_id === myTeamId || m.away_team_id === myTeamId));
  const side = (t: TeamLike | null, src: string | null, s: 'home' | 'away') => (
    <span className="pwt-m-team" data-side={s} data-win={win && t && win === t.id ? '' : undefined} data-lose={win && t && win !== t.id ? '' : undefined}>
      <span className="pwt-m-name">{t ? glue(t.name) : slotText(src)}</span>
      {t ? <TChip team={t} /> : <span className="pwt-m-ph" aria-hidden />}
    </span>
  );
  return (
    <li className="pwt-match" data-status={m.status} data-big={big ? '' : undefined} data-mine={mine ? '' : undefined}>
      <span className="pwt-m-meta">
        {m.status === 'live' && <span className="pw-live-dot" data-on="" />}
        {meta || 'To be scheduled'}
      </span>
      {side(home, m.home_source, 'home')}
      <span className="pwt-m-score">
        {played ? (
          <>
            <b>{m.home_score}</b>
            <i>–</i>
            <b>{m.away_score}</b>
          </>
        ) : (
          <i>v</i>
        )}
        {pens && (
          <small>
            {m.home_pens}–{m.away_pens} pens
          </small>
        )}
      </span>
      {side(away, m.away_source, 'away')}
    </li>
  );
};
