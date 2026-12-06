import React from 'react';
import type { Match, MatchEvent, MatchStage, Team } from '@/types/database.types';
import { MatchStatusBadge } from './Badge';
import { Crest, useCrestColors } from './Crest';
import { Link } from 'react-router-dom';
import { useTournamentPath } from '@/features/tournament/TournamentContext';
import { pensLabel, sideName, type FormatMatch } from '@/features/tournament/bracket/labels';

interface ScoreboardProps {
  match: Match;
  /** Same as `size="compact"`. */
  isCompact?: boolean;
  showLink?: boolean;
  /** compact: one dense row · default: broadcast scorebug · hero: display-scale scorebug. */
  size?: 'compact' | 'default' | 'hero';
  className?: string;
  /** Replaces the stage label in the footer (e.g. "Group A"). */
  meta?: string | null;
}

const STAGE_LABEL: Record<MatchStage, string> = {
  group: 'Group stage',
  quarter_final: 'Quarter-final',
  semi_final: 'Semi-final',
  third_place: 'Losers’ final',
  final: 'Final',
};

export const stageLabel = (stage: MatchStage) => STAGE_LABEL[stage] ?? String(stage).replace(/_/g, ' ');

export function kickoffLabel(match: Pick<Match, 'scheduled_at'>) {
  return match.scheduled_at
    ? new Date(match.scheduled_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
    : 'TBD';
}

const GOAL_TYPES = new Set(['goal', 'penalty_goal', 'own_goal']);

/** Goal events split by side (own goals count for the other side). */
export function goalsBySide(match: Match): { home: MatchEvent[]; away: MatchEvent[] } {
  const goals = (match.events ?? []).filter(e => GOAL_TYPES.has(e.event_type)).sort((a, b) => a.minute - b.minute);
  const home: MatchEvent[] = [];
  const away: MatchEvent[] = [];
  for (const g of goals) {
    const forHome = g.event_type === 'own_goal' ? g.team_id !== match.home_team_id : g.team_id === match.home_team_id;
    (forHome ? home : away).push(g);
  }
  return { home, away };
}

const goalText = (e: MatchEvent) =>
  `${e.player?.full_name ?? 'Goal'} ${e.minute}'${e.event_type === 'penalty_goal' ? ' (P)' : e.event_type === 'own_goal' ? ' (OG)' : ''}`;

/** Score box: ink plate normally, accent when live. Shows kick-off time before the match. */
const ScoreBox: React.FC<{ match: Match; className?: string; digitClass?: string; timeClass?: string; showPens?: boolean }> = ({
  match,
  className = '',
  digitClass = '',
  timeClass = '',
  showPens = true,
}) => {
  const live = match.status === 'live';
  const pens = pensLabel(match as FormatMatch);
  const pre = match.status === 'scheduled' || match.status === 'postponed' || match.status === 'cancelled';
  return (
    <div
      className={`flex items-center justify-center shrink-0 tabular-nums ${
        live ? 'bg-accent text-accent-ink' : pre ? 'bg-surface-2 text-ink' : 'bg-ink text-bg'
      } ${className}`}
      style={{ clipPath: 'var(--tf-plate)' }}
    >
      {pre ? (
        <span className={`font-mono font-bold ${timeClass}`}>{kickoffLabel(match)}</span>
      ) : (
        <span className="flex flex-col items-center">
          <span className={`font-display font-extrabold leading-none flex items-center gap-[0.18em] ${digitClass}`}>
            <span>{match.home_score}</span>
            <span className="opacity-50 font-normal">-</span>
            <span>{match.away_score}</span>
          </span>
          {pens && showPens && <span className="mt-1 font-mono text-[10px] leading-none opacity-80" data-testid="score-pens">{pens}</span>}
        </span>
      )}
    </div>
  );
};

const teamName = (t: Team | undefined, fallback: string) => t?.name ?? fallback;

/** Room of a crest for a side not known yet (no empty box drawn). */
const TbdSlot: React.FC = () => <span aria-hidden className="shrink-0" style={{ width: 'var(--sb-crest)', height: 'var(--sb-crest)' }} />;

/** Match code ("G-A-1", "SF1") when the format engine set one, else the match number. */
const codeOf = (match: Match) => (match as FormatMatch).code ?? `#${match.match_number}`;

/**
 * Big club crest over a hero plate, on the panel ground rather than the team-colour plate: a
 * club's badge usually carries its own colours, so it would vanish into a plate of the same
 * colour (and a logo is never given a plate of its own). The box is reserved even for a TBD side.
 */
const HeroCrest: React.FC<{ team?: Team; side: 'home' | 'away' }> = ({ team, side }) => (
  <div className={`min-w-0 flex pb-3 sm:pb-4 ${side === 'away' ? 'justify-end' : 'justify-start'}`}>
    <Crest team={team} name={team?.name ?? ''} size="var(--hero-crest)" />
  </div>
);

/** Team plate for the hero bug: flat team fill, readable ink. */
const HeroPlate: React.FC<{ team?: Team; side: 'home' | 'away'; goals: MatchEvent[]; placeholder?: string }> = ({ team, side, goals, placeholder }) => {
  const { fill, ink, edge } = useCrestColors(team?.primary_color, team?.secondary_color);
  const away = side === 'away';
  return (
    <div className={`min-w-0 flex flex-col ${away ? 'items-end text-right' : 'items-start'}`}>
      <div
        className={`w-full flex items-center gap-3 sm:gap-4 px-2.5 sm:px-5 min-h-[72px] sm:h-[104px] ${away ? 'flex-row-reverse' : ''}`}
        style={{
          background: fill ?? 'var(--surface-2)',
          color: ink ?? 'var(--ink)',
          boxShadow: edge ? `inset 0 -5px 0 ${edge}` : undefined,
        }}
      >
        <span className="tf-display text-inherit text-[18px] [[data-theme=matchday-press]_&]:max-sm:text-[14px] [[data-theme=knockout]_&]:max-sm:text-[14px] [[data-theme=tinker]_&]:max-sm:text-[14px] sm:text-[clamp(28px,3.6vw,52px)] [[data-theme=matchday-press]_&]:sm:text-[clamp(24px,2.7vw,38px)] leading-[0.95] sm:line-clamp-2 [overflow-wrap:anywhere]">
          {teamName(team, placeholder ?? (side === 'home' ? 'Home TBD' : 'Away TBD'))}
        </span>
      </div>
      {goals.length > 0 && (
        <ul className={`mt-2.5 flex flex-col gap-1 font-mono text-[11px] sm:text-xs text-muted ${away ? 'items-end' : ''}`}>
          {goals.map(g => (
            <li key={g.id}>{goalText(g)}</li>
          ))}
        </ul>
      )}
    </div>
  );
};

export const Scoreboard: React.FC<ScoreboardProps> = ({ match, isCompact = false, showLink = true, size, className = '', meta }) => {
  const path = useTournamentPath();
  const variant = size ?? (isCompact ? 'compact' : 'default');
  const home = match.home_team;
  const away = match.away_team;
  const live = match.status === 'live';
  const { home: homeGoals, away: awayGoals } = goalsBySide(match);
  const homeName = sideName(match as FormatMatch, 'home');
  const awayName = sideName(match as FormatMatch, 'away');

  let content: React.ReactNode;

  if (variant === 'compact') {
    content = (
      <div
        className={`grid grid-cols-[40px_minmax(0,1fr)_64px_minmax(0,1fr)] sm:grid-cols-[52px_minmax(0,1fr)_64px_minmax(0,1fr)] items-center gap-x-2 sm:gap-x-3 min-h-[48px] py-1.5 [--sb-crest:20px] sm:[--sb-crest:24px] ${
          showLink ? 'hover:bg-surface-2 transition-colors' : ''
        } ${className}`}
      >
        <span className="pl-2 sm:pl-3 font-mono text-[11px] text-muted tabular-nums">
          {live ? (
            <span className="tf-live">{match.current_minute ? `${match.current_minute}'` : 'Live'}</span>
          ) : match.status === 'completed' ? (
            pensLabel(match as FormatMatch) ? (
              <span title={pensLabel(match as FormatMatch) ?? undefined}>
                FT<span className="block text-[9.5px]">pens</span>
              </span>
            ) : (
              'FT'
            )
          ) : (
            codeOf(match)
          )}
        </span>
        <span className="flex items-center justify-end gap-1.5 sm:gap-2 min-w-0">
          <span className="line-clamp-2 sm:line-clamp-none sm:truncate text-sm leading-tight font-semibold text-ink text-right">{homeName}</span>
          {home ? <Crest team={home} name={home.name} size="var(--sb-crest)" /> : <TbdSlot />}
        </span>
        <ScoreBox match={match} className="h-8 w-16" digitClass="text-[19px]" timeClass="text-[12px]" showPens={false} />
        <span className="flex items-center gap-1.5 sm:gap-2 min-w-0 pr-2 sm:pr-3">
          {away ? <Crest team={away} name={away.name} size="var(--sb-crest)" /> : <TbdSlot />}
          <span className="line-clamp-2 sm:line-clamp-none sm:truncate text-sm leading-tight font-semibold text-ink">{awayName}</span>
        </span>
      </div>
    );
  } else if (variant === 'hero') {
    content = (
      <div className={`flex flex-col gap-4 ${className}`}>
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-4 tf-label">
            <MatchStatusBadge status={match.status} minute={match.current_minute} />
            <span>{stageLabel(match.stage)}</span>
            <span className="hidden sm:inline">{(match as FormatMatch).code ?? `Match ${match.match_number}`}</span>
            <span className="hidden sm:inline">{match.venue}</span>
          </div>
          {match.status === 'scheduled' && <span className="tf-label">Kick-off {kickoffLabel(match)}</span>}
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-start [--hero-crest:48px] sm:[--hero-crest:84px]">
          <HeroCrest team={home} side="home" />
          <span aria-hidden />
          <HeroCrest team={away} side="away" />
          <HeroPlate team={home} side="home" goals={homeGoals} placeholder={homeName} />
          <ScoreBox
            match={match}
            className="h-[72px] sm:h-[104px] min-w-[96px] sm:min-w-[208px] px-3 sm:px-6"
            digitClass="text-[44px] sm:text-[84px]"
            timeClass="text-[20px] sm:text-[40px]"
          />
          <HeroPlate team={away} side="away" goals={awayGoals} placeholder={awayName} />
        </div>
      </div>
    );
  } else {
    content = (
      <div
        className={`tf-panel overflow-hidden ${showLink ? 'transition-colors hover:border-muted' : ''} ${className}`}
        style={{ boxShadow: 'none' }}
      >
        <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-stretch">
          <div
            className="flex flex-col sm:flex-row items-start sm:items-center gap-2 sm:gap-3 min-w-0 px-3 sm:px-4 py-3 [--sb-crest:28px] sm:[--sb-crest:40px]"
            style={{ boxShadow: `inset 4px 0 0 ${home?.primary_color ?? 'var(--line)'}` }}
          >
            {home ? <Crest team={home} name={home.name} size="var(--sb-crest)" /> : <TbdSlot />}
            <span className="min-w-0">
              <span className="block font-display font-extrabold uppercase text-[15px] sm:text-[20px] leading-[1.05] text-ink line-clamp-2 sm:line-clamp-none sm:truncate">
                {homeName}
              </span>
              <span className="tf-label !text-[9.5px] block mt-1.5">Home</span>
            </span>
          </div>
          <ScoreBox
            match={match}
            className="min-w-[84px] sm:min-w-[112px] px-3 my-2.5"
            digitClass="text-[26px] sm:text-[32px]"
            timeClass="text-[15px] sm:text-[17px]"
          />
          <div
            className="flex flex-col-reverse sm:flex-row items-end sm:items-center justify-end gap-2 sm:gap-3 min-w-0 px-3 sm:px-4 py-3 text-right [--sb-crest:28px] sm:[--sb-crest:40px]"
            style={{ boxShadow: `inset -4px 0 0 ${away?.primary_color ?? 'var(--line)'}` }}
          >
            <span className="min-w-0">
              <span className="block font-display font-extrabold uppercase text-[15px] sm:text-[20px] leading-[1.05] text-ink line-clamp-2 sm:line-clamp-none sm:truncate">
                {awayName}
              </span>
              <span className="tf-label !text-[9.5px] block mt-1.5">Away</span>
            </span>
            {away ? <Crest team={away} name={away.name} size="var(--sb-crest)" /> : <TbdSlot />}
          </div>
        </div>
        <div className="flex items-center justify-between gap-3 px-3 sm:px-4 py-2 border-t border-line">
          <div className="flex items-center gap-3 min-w-0 tf-label !text-[10px] overflow-hidden">
            <span className="shrink-0">{meta ?? stageLabel(match.stage)}</span>
            <span className="shrink-0">{codeOf(match)}</span>
            <span className="truncate hidden sm:inline">{match.venue}</span>
            {(homeGoals.length > 0 || awayGoals.length > 0) && (
              <span className="truncate normal-case tracking-normal text-muted hidden md:inline">
                {[...homeGoals, ...awayGoals]
                  .sort((a, b) => a.minute - b.minute)
                  .map(goalText)
                  .join('  ·  ')}
              </span>
            )}
          </div>
          <span className="shrink-0">
            <MatchStatusBadge status={match.status} minute={match.current_minute} />
          </span>
        </div>
      </div>
    );
  }

  if (showLink) {
    return (
      <Link to={path(`/matches/${match.id}`)} className="block" aria-label={`${homeName} v ${awayName}`}>
        {content}
      </Link>
    );
  }
  return <>{content}</>;
};
