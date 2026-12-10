import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ArrowLeftRight, Flag, Lock, MoreVertical, RotateCcw, Trophy, Undo2 } from 'lucide-react';
import { inkOn } from '@/components/ui/Crest';
import { useToast } from '@/components/ui/Toast';
import { haptic } from '@/lib/haptics';
import type { LiveMatch } from '@/lib/matchday/contract';
import { liveApi } from '@/lib/matchday/liveApi';
import type { BadmintonActionBody, BoardTeam } from '@/lib/matchday/refereeTypes';
import {
  addRally,
  categoryOf,
  currentGame,
  currentGameNumber,
  gamesLine,
  gamesWon,
  newScore,
  pressure,
  server,
  serviceCourt,
  undoRally,
  type BadmintonScore,
  type BadmintonSettings,
  type Side,
} from '@/lib/sport/badminton';
import { totalRallies } from '@/lib/sport/badmintonMatch';
import type { BadmintonProgressResult } from '@/lib/sport/badmintonProgress';
import { Sheet } from './Sheet';
import { badmintonRoundName, kickoff } from './labels';
import { useWakeLock } from './useWakeLock';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const codeOf = (e: unknown) => (e && typeof e === 'object' && 'code' in e ? String((e as { code: unknown }).code) : '');
const liveOf = (e: unknown): LiveMatch | null => {
  const d = e && typeof e === 'object' && 'details' in e ? (e as { details?: { live?: LiveMatch } }).details : undefined;
  return d?.live ?? null;
};

/** A shuttlecock: who serves. */
const Shuttle: React.FC<{ className?: string; title?: string }> = ({ className, title }) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" role="img" aria-label={title ?? 'Serving'}>
    <circle cx="12" cy="19" r="3" fill="currentColor" />
    <path d="M9.5 17 5 4h14l-4.5 13" />
    <path d="M8 9h8M12 4v12" />
  </svg>
);

/** Player photos of an entry (singles: one, doubles: two), initials when there is none. */
const EntryFaces: React.FC<{ team: BoardTeam | undefined; ink: string }> = ({ team, ink }) => {
  const players = (team?.players ?? []).slice(0, 2);
  if (!players.length) return null;
  return (
    <div className="flex -space-x-2 justify-center">
      {players.map(p =>
        p.photo_url ? (
          <img key={p.id} src={p.photo_url} alt="" className="w-12 h-12 rounded-[12px] object-cover border-2" style={{ borderColor: ink }} loading="lazy" />
        ) : (
          <span key={p.id} className="w-12 h-12 rounded-[12px] border-2 flex items-center justify-center font-bold text-base" style={{ borderColor: ink, color: ink }}>
            {(p.nickname || p.full_name)
              .split(/\s+/)
              .map(w => w[0])
              .join('')
              .slice(0, 2)
              .toUpperCase()}
          </span>
        ),
      )}
    </div>
  );
};

interface Req {
  body: BadmintonActionBody;
}

/**
 * The badminton scorer (docs/design/BADMINTON.md 2.3): toss, then one tap on the side that won
 * each rally. Taps apply at once on this phone with the shared rules (src/lib/sport/badminton.ts)
 * and go to the server one at a time with the rally count they were based on, so a second phone
 * tapping the same rally is refused (stale_score) and this phone takes the server's score.
 */
export const BadmintonControl: React.FC<{
  match: LiveMatch;
  teams: Map<string, BoardTeam>;
  settings: BadmintonSettings;
  allMatches: LiveMatch[];
  backTo: string;
  onLive: (live: LiveMatch | null) => void;
  onReload: () => void;
}> = ({ match, teams, settings, allMatches, backTo, onLive, onReload }) => {
  const toast = useToast();
  const cat = categoryOf(settings, match.category);
  const serverScore = useMemo(() => match.badminton ?? newScore(cat?.rules ?? null), [match.badminton, cat?.rules]);
  const [local, setLocalState] = useState<BadmintonScore | null>(null);
  const localRef = useRef<BadmintonScore | null>(null);
  const setLocal = (s: BadmintonScore | null) => {
    localRef.current = s;
    setLocalState(s);
  };
  const queue = useRef<Req[]>([]);
  const running = useRef(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [flipped, setFlipped] = useState(false);
  const [menu, setMenu] = useState(false);
  const [confirm, setConfirm] = useState<{ kind: 'retire'; side: Side | null } | { kind: 'reopen' } | null>(null);
  const [tossSide, setTossSide] = useState<Side | null>(null);

  const score = local ?? serverScore;
  const live = match.status === 'live' || match.status === 'half_time';
  const wonHere = !!local?.winner;
  const finished = match.status === 'completed' || wonHere;
  const wake = useWakeLock(live);

  // A different match: forget this one's pending overlay.
  useEffect(() => {
    queue.current = [];
    setLocal(null);
    setTossSide(null);
  }, [match.match_id]);

  const teamOf = (s: Side) => teams.get((s === 'home' ? match.home_team_id : match.away_team_id) ?? '');
  const nameOf = (s: Side) => teamOf(s)?.name ?? 'To be decided';

  const announce = useCallback(
    (p: BadmintonProgressResult | undefined) => {
      if (!p) return;
      const name = (id: string | undefined) => (id ? teams.get(id)?.name ?? 'The winner' : '');
      if (p.completed) toast.success('Tournament complete', `${name(p.champion)} wins ${cat?.name ?? p.category}. Every category has its champion.`);
      else if (p.champion) toast.success(`${cat?.name ?? p.category} champion`, name(p.champion));
      else if (p.next_round) toast.success('Next round drawn', `${p.next_round.codes.length} match${p.next_round.codes.length === 1 ? '' : 'es'} in ${cat?.name ?? p.category}`);
    },
    [teams, toast, cat?.name],
  );

  /** Sends the queued writes one at a time (a 409 stale race is retried; anything else resets to the server). */
  const pump = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    try {
      while (queue.current.length) {
        const req = queue.current[0];
        let attempt = 0;
        let res;
        for (;;) {
          try {
            res = await liveApi.badminton(match.match_id, req.body);
            break;
          } catch (e) {
            if (codeOf(e) === 'stale' && attempt++ < 3) continue;
            throw e;
          }
        }
        queue.current.shift();
        onLive(res.live);
        announce(res.progress);
      }
      setLocal(null);
    } catch (e) {
      queue.current = [];
      setLocal(null);
      haptic('rejected');
      const fresh = liveOf(e);
      if (fresh) onLive(fresh);
      if (codeOf(e) === 'stale_score') toast.info('Score updated', 'Another phone scored that rally. This is the score now.');
      else toast.error('Not saved', message(e));
      onReload();
    } finally {
      running.current = false;
    }
  }, [match.match_id, onLive, onReload, announce, toast]);

  const send = (body: BadmintonActionBody) => {
    queue.current.push({ body });
    void pump();
  };

  const rally = (s: Side) => {
    const cur = localRef.current ?? serverScore;
    if (match.status !== 'live' || cur.winner) return;
    const r = addRally(cur, s);
    setLocal(r.score);
    haptic(r.match_won ? 'soldWon' : r.game_won ? 'sold' : 'tap');
    send({ action: 'rally', side: s, seq: totalRallies(cur) });
  };

  const undo = () => {
    const cur = localRef.current ?? serverScore;
    if (!totalRallies(cur)) return;
    haptic('tap');
    if (match.status === 'completed' && !local) {
      // Reopens on the server (refused once the next round is drawn).
      void once('undo', { action: 'undo' });
      return;
    }
    setLocal(undoRally(cur));
    send({ action: 'undo', seq: totalRallies(cur) });
  };

  /** A write that is not a rally: waits for the server. */
  const once = async (key: string, body: BadmintonActionBody) => {
    if (busy || running.current || queue.current.length) return;
    setBusy(key);
    try {
      const r = await liveApi.badminton(match.match_id, body);
      onLive(r.live);
      announce(r.progress);
      setConfirm(null);
      setMenu(false);
      if (body.action === 'retire' || body.action === 'reopen' || body.action === 'undo') onReload();
    } catch (e) {
      haptic('rejected');
      toast.error('Not saved', message(e));
    } finally {
      setBusy(null);
    }
  };

  const won = gamesWon(score);
  const game = currentGame(score);
  const serving = finished ? null : server(score);
  const court = finished ? null : serviceCourt(score);
  const press = finished ? null : pressure(score);
  const sides: Side[] = flipped ? ['away', 'home'] : ['home', 'away'];
  const winnerSide: Side | null = score.winner ?? (match.winner_team_id ? (match.winner_team_id === match.home_team_id ? 'home' : 'away') : null);
  const result = [...match.events].reverse().find(e => e.kind === 'full_time');
  const retired = result?.data && (result.data.retired === 'home' || result.data.retired === 'away') ? (result.data.retired as Side) : null;
  const roundName = badmintonRoundName(match, allMatches);
  const rules = score.rules;
  const line = gamesLine(score);

  return (
    <div className="max-w-xl mx-auto pb-24" data-testid="ref-match" data-sport="badminton" data-status={finished ? 'completed' : match.status}>
      {/* Top bar */}
      <div className="sticky top-0 z-20 -mx-3 px-3 py-2 bg-bg/95 backdrop-blur border-b border-line flex items-center gap-2">
        <Link to={backTo} className="w-11 h-11 -ml-2 flex items-center justify-center text-ink" aria-label="All matches" data-testid="ref-back">
          <ArrowLeft className="w-5 h-5" />
        </Link>
        <div className="flex-1 min-w-0 text-sm leading-tight">
          <p className="font-semibold text-ink truncate">{cat?.name ?? match.category ?? 'Badminton'}</p>
          <p className="text-muted text-xs truncate">{[roundName, match.venue, match.code].filter(Boolean).join(' · ')}</p>
        </div>
        {wake && (
          <span className="text-[10px] font-mono uppercase tracking-widest text-muted flex items-center gap-1" title="Screen stays on">
            <Lock className="w-3 h-3" /> on
          </span>
        )}
        {match.status !== 'completed' && match.home_team_id && match.away_team_id && (
          <button type="button" onClick={() => setMenu(true)} className="w-11 h-11 -mr-2 flex items-center justify-center text-ink" aria-label="More" data-testid="bad-menu">
            <MoreVertical className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* Not started: the toss */}
      {match.status === 'scheduled' && (
        <section className="pt-5 space-y-4" data-testid="bad-toss">
          <div className="text-center space-y-1">
            <p className="tf-label">Toss</p>
            <p className="text-ink font-semibold text-lg">Who serves first?</p>
            <p className="text-xs text-muted">
              {match.scheduled_at ? `${kickoff(match.scheduled_at)} · ` : ''}
              Best of {rules.best_of} · {rules.points_to_win} points (cap {rules.cap})
            </p>
          </div>
          {match.home_team_id && match.away_team_id ? (
            <>
              <div className="grid grid-cols-2 gap-3">
                {(['home', 'away'] as Side[]).map(s => {
                  const t = teamOf(s);
                  const on = tossSide === s;
                  return (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setTossSide(s)}
                      aria-pressed={on}
                      className={`min-h-32 rounded-[16px] p-3 flex flex-col items-center justify-center gap-2 border-4 font-semibold ${on ? 'border-accent' : 'border-transparent'}`}
                      style={{ background: t?.primary_color ?? undefined, color: inkOn(t?.primary_color) }}
                      data-testid={`bad-toss-${s}`}
                    >
                      <EntryFaces team={t} ink={inkOn(t?.primary_color)} />
                      <span className="text-center leading-tight break-words">{nameOf(s)}</span>
                      {on && <Shuttle className="w-6 h-6" />}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                disabled={!tossSide || !!busy}
                onClick={() => tossSide && void once('start', { action: 'start', first_server: tossSide })}
                className="w-full min-h-16 rounded-[14px] bg-accent text-accent-ink text-lg font-bold flex items-center justify-center gap-2 active:scale-[0.99] disabled:opacity-50"
                data-testid="bad-start"
              >
                <Shuttle className="w-6 h-6" /> Start the match
              </button>
            </>
          ) : (
            <p className="text-center text-muted py-8">Both entries are needed before the match can start.</p>
          )}
        </section>
      )}

      {/* Live / finished: the scoreboard and the tap targets */}
      {match.status !== 'scheduled' && (
        <section className="pt-3 space-y-3">
          <div className="flex items-center justify-between text-xs text-muted font-mono uppercase tracking-widest">
            <span data-testid="bad-game">{finished ? 'Final' : `Game ${currentGameNumber(score)} of ${rules.best_of}`}</span>
            <span className="truncate" data-testid="bad-line">{line || '0-0'}</span>
            <button type="button" onClick={() => setFlipped(f => !f)} className="min-h-9 px-2 flex items-center gap-1 text-muted normal-case tracking-normal" aria-label="Swap ends" data-testid="bad-swap">
              <ArrowLeftRight className="w-4 h-4" /> Swap
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3">
            {sides.map(s => {
              const t = teamOf(s);
              const ink = inkOn(t?.primary_color);
              const isServer = serving === s;
              const pr = press?.side === s ? press.kind : null;
              const isWinner = finished && winnerSide === s;
              return (
                <button
                  key={s}
                  type="button"
                  disabled={finished || match.status !== 'live'}
                  onClick={() => rally(s)}
                  className={`relative min-h-[46dvh] rounded-[18px] p-3 flex flex-col items-center justify-between gap-2 select-none touch-manipulation active:scale-[0.985] transition-transform border-4 ${
                    isServer ? 'border-accent' : t?.primary_color ? 'border-transparent' : 'border-line'
                  } ${t?.primary_color ? '' : 'bg-surface text-ink'} ${finished && !isWinner ? 'opacity-55' : ''} disabled:cursor-default`}
                  style={t?.primary_color ? { background: t.primary_color, color: ink } : undefined}
                  data-testid={`bad-side-${s}`}
                  aria-label={`Rally to ${nameOf(s)}`}
                >
                  <div className="w-full flex flex-col items-center gap-1.5 min-w-0">
                    <EntryFaces team={t} ink={ink} />
                    <span className="text-sm font-semibold text-center leading-tight break-words max-w-full">{nameOf(s)}</span>
                  </div>
                  <div className="flex flex-col items-center">
                    <span className="font-mono tabular-nums font-black leading-none text-[clamp(72px,26vw,140px)]" data-testid={`bad-points-${s}`}>
                      {game[s]}
                    </span>
                    <span className="mt-1 text-xs font-semibold uppercase tracking-widest" data-testid={`bad-games-${s}`}>
                      Games {won[s]}
                    </span>
                  </div>
                  <div className="min-h-12 flex flex-col items-center justify-end gap-1">
                    {isServer && (
                      <span className="flex items-center gap-1 text-xs font-bold uppercase tracking-wider" data-testid={`bad-server-${s}`}>
                        <Shuttle className="w-5 h-5" /> {court === 'right' ? 'Right court' : 'Left court'}
                      </span>
                    )}
                    {pr && (
                      <span className="px-2 py-0.5 rounded-full bg-bg text-ink text-[11px] font-black uppercase tracking-widest" data-testid={`bad-pressure-${s}`}>
                        {pr === 'match_point' ? 'Match point' : 'Game point'}
                      </span>
                    )}
                    {isWinner && (
                      <span className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-bg text-ink text-xs font-black uppercase tracking-widest" data-testid="bad-winner">
                        <Trophy className="w-4 h-4" /> Winner
                      </span>
                    )}
                    {finished && retired === s && <span className="text-xs font-bold uppercase tracking-widest">{result?.note === 'walkover' ? 'Walkover' : 'Retired'}</span>}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Undo (and reopen once finished) */}
          <div className="grid grid-cols-1 gap-2">
            {(live || (match.status === 'completed' && totalRallies(score) > 0 && !retired)) && (
              <button
                type="button"
                onClick={undo}
                disabled={!totalRallies(score) || !!busy}
                className="w-full min-h-14 rounded-[12px] border border-line bg-surface text-ink text-base font-semibold flex items-center justify-center gap-2 active:scale-[0.99] disabled:opacity-40"
                data-testid="bad-undo"
              >
                <Undo2 className="w-5 h-5" /> Undo last rally
              </button>
            )}
            {match.status === 'completed' && match.away_team_id && (
              <button
                type="button"
                onClick={() => setConfirm({ kind: 'reopen' })}
                disabled={!!busy}
                className="w-full min-h-12 rounded-[12px] border border-warn text-warn font-semibold flex items-center justify-center gap-2"
                data-testid="bad-reopen"
              >
                <RotateCcw className="w-4 h-4" /> Reopen
              </button>
            )}
          </div>
          {finished && winnerSide && (
            <p className="text-center text-sm text-muted" data-testid="bad-result">
              {nameOf(winnerSide)} won{line ? ` ${winnerSide === 'away' ? gamesLine(score, true) : line}` : ''}
              {retired ? ` (${result?.note === 'walkover' ? 'walkover' : 'retired'})` : ''}
            </p>
          )}
        </section>
      )}

      {/* Overflow: retire / walkover */}
      <Sheet open={menu} onClose={() => setMenu(false)} title="Match" testId="bad-menu-sheet">
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => {
              setMenu(false);
              setConfirm({ kind: 'retire', side: null });
            }}
            className="w-full min-h-14 px-4 rounded-[12px] border border-bad text-bad font-semibold flex items-center gap-2"
            data-testid="bad-retire-open"
          >
            <Flag className="w-5 h-5" /> {match.status === 'live' ? 'Retirement' : 'Walkover'}
          </button>
        </div>
      </Sheet>

      {/* Confirm: retire / walkover */}
      <Sheet
        open={confirm?.kind === 'retire'}
        onClose={() => setConfirm(null)}
        title={match.status === 'live' ? 'Who retires?' : 'Walkover: who does not play?'}
        testId="bad-retire"
      >
        {confirm?.kind === 'retire' && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              {(['home', 'away'] as Side[]).map(s => (
                <button
                  key={s}
                  type="button"
                  aria-pressed={confirm.side === s}
                  onClick={() => setConfirm({ kind: 'retire', side: s })}
                  className={`min-h-14 px-3 rounded-[12px] border-2 font-semibold text-ink break-words ${confirm.side === s ? 'border-bad' : 'border-line'}`}
                  data-testid={`bad-retire-${s}`}
                >
                  {nameOf(s)}
                </button>
              ))}
            </div>
            <p className="text-sm text-muted">
              {confirm.side ? `${nameOf(confirm.side === 'home' ? 'away' : 'home')} wins the match.` : 'The other side wins the match.'} Undo or Reopen takes it back.
            </p>
            <button
              type="button"
              disabled={!confirm.side || !!busy}
              onClick={() => confirm.side && void once('retire', { action: 'retire', side: confirm.side })}
              className="w-full min-h-14 rounded-[12px] bg-bad text-bg font-bold disabled:opacity-50"
              data-testid="bad-retire-confirm"
            >
              {match.status === 'live' ? 'Confirm retirement' : 'Confirm walkover'}
            </button>
          </div>
        )}
      </Sheet>

      {/* Confirm: reopen */}
      <Sheet open={confirm?.kind === 'reopen'} onClose={() => setConfirm(null)} title="Reopen this match?" testId="bad-reopen-sheet">
        <div className="space-y-3">
          <p className="text-sm text-muted">
            The result is taken back and the match is live again{retired ? '' : ', with the winning rally undone'}. Not possible once the next round is drawn.
          </p>
          <button
            type="button"
            disabled={!!busy}
            onClick={() => void once('reopen', { action: 'reopen' })}
            className="w-full min-h-14 rounded-[12px] bg-warn text-bg font-bold flex items-center justify-center gap-2"
            data-testid="bad-reopen-confirm"
          >
            <RotateCcw className="w-5 h-5" /> Reopen
          </button>
        </div>
      </Sheet>
    </div>
  );
};
