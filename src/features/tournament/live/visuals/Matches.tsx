import React from 'react';
import { Crest, type TeamsById } from './shared';
import { kickOff, matchWinner, slotText, tieName, type BoardMatch } from './model';

/** One match line: kick-off · pitch, home v away (crest + name, or the placeholder), the score and pens. */
export const MatchLine: React.FC<{ m: BoardMatch; teamsById: TeamsById; myTeamId?: string | null; crest: number; big?: boolean }> = ({
  m,
  teamsById,
  myTeamId,
  crest,
  big,
}) => {
  const home = m.home_team_id ? teamsById[m.home_team_id] : null;
  const away = m.away_team_id ? teamsById[m.away_team_id] : null;
  const played = m.status === 'live' || m.status === 'completed';
  const win = matchWinner(m);
  const ko = kickOff(m.scheduled_at);
  const meta = [m.status === 'live' ? null : ko, m.venue, m.code && !/^G-/.test(m.code) ? tieName(m.code) : m.code].filter(Boolean).join(' · ');
  const pens = m.home_pens != null && m.away_pens != null;
  const mine = (m.home_team_id && m.home_team_id === myTeamId) || (m.away_team_id && m.away_team_id === myTeamId);
  return (
    <li className="tv-match" data-status={m.status} data-big={big ? '' : undefined} data-mine={mine ? '' : undefined}>
      <span className="tv-m-meta rd-label">
        {m.status === 'live' && <span className="tv-live-dot" aria-hidden />}
        {m.status === 'live' ? 'Live' : null}
        {m.status === 'live' && meta ? ' · ' : null}
        {meta}
      </span>
      <span className="tv-m-team" data-side="home" data-win={win && win === m.home_team_id ? '' : undefined}>
        <span className="tv-m-name rd-display">{home?.name ?? slotText(m.home_source)}</span>
        {home ? <Crest team={home} size={crest} /> : <span className="tv-ph-crest" style={{ width: crest, height: crest }} aria-hidden />}
      </span>
      <span className="tv-m-score rd-display">
        {played ? (
          <span className="tv-m-nums">
            {m.home_score}
            <i>–</i>
            {m.away_score}
          </span>
        ) : (
          <span className="tv-m-v">v</span>
        )}
        {pens && (
          <small className="rd-label">
            {m.home_pens}–{m.away_pens} pens
          </small>
        )}
      </span>
      <span className="tv-m-team" data-side="away" data-win={win && win === m.away_team_id ? '' : undefined}>
        {away ? <Crest team={away} size={crest} /> : <span className="tv-ph-crest" style={{ width: crest, height: crest }} aria-hidden />}
        <span className="tv-m-name rd-display">{away?.name ?? slotText(m.away_source)}</span>
      </span>
    </li>
  );
};
