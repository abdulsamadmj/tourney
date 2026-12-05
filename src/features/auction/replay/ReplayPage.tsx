/**
 * `/t/:slug/replay`: the auction played back on the real big-screen stage of the tournament's theme
 * (public like the big screen). The timeline (GET /api/tournaments/:id/replay, built by
 * src/lib/auction/replay.ts) drives a simulated LiveAuctionState (useReplayAuction) into the same
 * LiveAuctionStage the live /auction screen uses: ceremonies, SFX, bid flashes and the clock all
 * behave as they did live.
 *
 * Controls (auto-hiding, like a video player): play / pause, 1x / 2x / 4x, "skip the gaps" (jumps
 * over dead time between lots), a scrubber with lot markers, previous / next lot, "Lot 12 / 44",
 * and Share (copies a link to this moment). `?t=<seconds>` or `?lot=<n>` opens at a moment.
 * Keys: K play / pause, ← → previous / next lot (Space stays the overlays' "skip", never a button
 * press). A click on the stage plays / pauses; on touch, a tap first brings the controls back,
 * then plays / pauses. Paused freezes the whole stage (useStageFreeze: stage time, overlays,
 * ceremonies, CSS / Motion animations, sound) and play carries on from the same frame. A hidden
 * tab pauses and resumes on return. Sound follows the stage's sound toggle; the narrator is off
 * by default here.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, ChevronsRight, Pause, Play, Share2, SkipBack, SkipForward } from 'lucide-react';
import { useTournament } from '@/features/tournament/TournamentContext';
import { dataService } from '@/lib/supabase/dataService';
import { LOT_SEEK_LEAD_MS, lotAt, lotSeekTime, replayGaps, replayMomentFromSearch, type ReplayLot, type ReplayTimeline } from '@/lib/auction/replay';
import { LiveAuctionStage, useChromeActive } from '../LiveAuctionScreen';
import { StageClockContext } from '../live/stageClock';
import { useReplayAuction } from './useReplayAuction';
import { useStageFreeze } from './useStageFreeze';
import { REPLAY_SPEEDS, useReplayClock, type ReplayClock } from './useReplayClock';

type Load = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ready'; tl: ReplayTimeline };

function useTimeline(tournamentId: string): Load {
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  useEffect(() => {
    let alive = true;
    setLoad({ kind: 'loading' });
    dataService
      .getReplay(tournamentId)
      .then(tl => alive && setLoad({ kind: 'ready', tl }))
      .catch(e => alive && setLoad({ kind: 'error', message: e instanceof Error ? e.message : String(e) }));
    return () => {
      alive = false;
    };
  }, [tournamentId]);
  return load;
}

/** m:ss or h:mm:ss */
export function fmtClock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

export const ReplayPage: React.FC = () => {
  const { tournament, path } = useTournament();
  const load = useTimeline(tournament.id);

  useEffect(() => {
    const prev = document.title;
    document.title = `Auction replay · ${tournament.name}`;
    return () => {
      document.title = prev;
    };
  }, [tournament.name]);

  if (load.kind === 'ready' && load.tl.lots.length) return <ReplayPlayer tl={load.tl} />;
  return (
    <div className="h-dvh w-full flex flex-col items-center justify-center gap-3 bg-bg text-ink font-body p-6 text-center" data-replay-state={load.kind}>
      {load.kind === 'loading' ? (
        <>
          <div className="w-10 h-10 rounded-full border-4 border-line border-t-accent animate-spin" />
          <p className="font-mono text-xs uppercase tracking-widest text-muted">Rewinding the auction…</p>
        </>
      ) : (
        <>
          <p className="font-display text-2xl font-extrabold uppercase tracking-wide">{load.kind === 'error' ? 'Could not load the replay' : 'Nothing to replay yet'}</p>
          <p className="text-sm text-muted max-w-sm">
            {load.kind === 'error' ? load.message : 'The replay appears once the auction has had its first lot.'}
          </p>
          <Link to={path()} className="tf-btn tf-btn-quiet mt-2">
            Back to {tournament.name}
          </Link>
        </>
      )}
    </div>
  );
};

const ReplayPlayer: React.FC<{ tl: ReplayTimeline }> = ({ tl }) => {
  const { tournament, settings } = useTournament();
  const initial = useMemo(() => (typeof window === 'undefined' ? null : replayMomentFromSearch(tl, window.location.search)), [tl]);
  const clock = useReplayClock(tl, initial ?? 0);
  const live = useReplayAuction(tl, clock, tournament, settings);
  useStageFreeze();

  // A hidden tab pauses (timers throttle there, and nobody is watching) and plays on return.
  const clockRef = useRef(clock);
  clockRef.current = clock;
  useEffect(() => {
    let auto = false;
    const onVisibility = () => {
      const c = clockRef.current;
      if (document.visibilityState === 'hidden') {
        if (c.anchor.playing) {
          auto = true;
          c.pause();
        }
      } else if (auto) {
        auto = false;
        c.play();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  return (
    <StageClockContext.Provider value={clock.stageClock}>
      <LiveAuctionStage live={live} narratorContext="replay" liveWiring={false} resetKey={clock.seekSeq}>
        <ReplayControls tl={tl} clock={clock} />
      </LiveAuctionStage>
    </StageClockContext.Provider>
  );
};

const OUTCOME_CLASS: Record<ReplayLot['outcome'], string> = {
  sold: 'bg-accent',
  unsold: 'bg-muted',
  undone: 'bg-warn',
  open: 'bg-ink',
};

const ReplayControls: React.FC<{ tl: ReplayTimeline; clock: ReplayClock }> = ({ tl, clock }) => {
  const { tournament, path } = useTournament();
  const chrome = useChromeActive(3200);
  const [started, setStarted] = useState(false);
  const [copied, setCopied] = useState(false);
  const { t, playing, speed, skipGaps, seek, toggle, setSpeed, setSkipGaps } = clock;
  // A lot counts from its seek point (just before it opens), so "Next lot" shows the new number.
  const lot = lotAt(tl, t + LOT_SEEK_LEAD_MS);
  const players = useMemo(() => new Map(tl.players.map(p => [p.id, p])), [tl]);
  const gaps = useMemo(() => replayGaps(tl), [tl]);
  const total = tl.lots.length;
  const duration = Math.max(1, tl.duration);
  const pct = (x: number) => `${Math.min(100, Math.max(0, (x / duration) * 100))}%`;

  const prevLot = useCallback(() => {
    const cur = lotAt(tl, clock.t + LOT_SEEK_LEAD_MS);
    if (!cur) return seek(0);
    // Back to the start of this lot, unless it only just began: then the one before.
    const target = clock.t - lotSeekTime(cur) > 3000 ? cur : tl.lots[cur.n - 2] ?? cur;
    seek(lotSeekTime(target));
  }, [tl, clock.t, seek]);
  const nextLot = useCallback(() => {
    const next = tl.lots.find(l => lotSeekTime(l) > clock.t + 50);
    if (next) seek(lotSeekTime(next));
    else seek(tl.duration);
  }, [tl, clock.t, seek]);

  const start = useCallback(() => {
    setStarted(true);
    clock.play();
  }, [clock]);

  // Keys: K play / pause; arrows: previous / next lot (Space stays the overlays' "skip").
  const keys = useRef({ toggle, prevLot, nextLot, start, started });
  keys.current = { toggle, prevLot, nextLot, start, started };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable) && (el as HTMLInputElement).type !== 'range') return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const k = keys.current;
      if (e.key === 'k' || e.key === 'K') {
        e.preventDefault();
        if (!k.started) k.start();
        else k.toggle();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        k.prevLot();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        k.nextLot();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // A click on the stage plays / pauses, like a video. Not on the controls, the sound chrome, a
  // ceremony (its click is the skip), or any link / button / field. On touch, a tap while the
  // controls are hidden only brings them back (useChromeActive); the next tap plays / pauses.
  const visibleRef = useRef(false);
  useEffect(() => {
    let downType = '';
    let downVisible = false;
    const onDown = (e: PointerEvent) => {
      downType = e.pointerType;
      downVisible = visibleRef.current;
    };
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0) return;
      const el = e.target instanceof Element ? e.target : null;
      if (!el?.closest('[data-screen="live-auction"]')) return;
      if (el.closest('button, a, input, select, textarea, label, [role="button"], [data-replay-controls], [data-replay-start], [data-chrome], [data-overlay]')) return;
      if (window.getSelection()?.toString()) return;
      if (downType === 'touch' && !downVisible) return;
      const k = keys.current;
      if (!k.started) k.start();
      else k.toggle();
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('click', onClick);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('click', onClick);
    };
  }, []);

  const share = async () => {
    const url = `${window.location.origin}${path('/replay')}?t=${Math.floor(t / 1000)}`;
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = url;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const visible = chrome || !playing;
  visibleRef.current = visible;
  const lotPlayer = lot ? players.get(lot.player_id) : null;

  return (
    <>
      {!started && (
        <div
          className="absolute inset-0 z-[76] flex items-center justify-center bg-bg/55 backdrop-blur-[2px]"
          data-replay-start=""
          onClick={e => e.target === e.currentTarget && start()}
        >
          <button
            type="button"
            onClick={start}
            className="group flex flex-col items-center gap-4 rounded-card bg-surface/95 border border-line px-10 py-8 shadow-card text-ink"
            aria-label="Play the replay"
          >
            <span className="flex h-20 w-20 items-center justify-center rounded-full bg-accent text-accent-ink transition-transform group-hover:scale-105">
              <Play size={38} fill="currentColor" aria-hidden />
            </span>
            <span className="font-display text-2xl font-extrabold uppercase tracking-wide">Auction replay</span>
            <span className="font-mono text-[11px] uppercase tracking-widest text-muted">
              {tournament.name} · {total} lots · {fmtClock(tl.duration)}
              {t > 0 ? ` · from ${fmtClock(t)}` : ''}
            </span>
          </button>
        </div>
      )}

      <div
        className={`absolute inset-x-0 bottom-0 z-[75] px-2 pb-2 sm:px-4 sm:pb-3 pointer-coarse:pb-[calc(0.5rem+env(safe-area-inset-bottom,0px))] pointer-coarse:pl-[calc(0.5rem+env(safe-area-inset-left,0px))] pointer-coarse:pr-[calc(0.5rem+env(safe-area-inset-right,0px))] transition-opacity duration-300 hover:opacity-100 focus-within:opacity-100 ${visible ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
        data-replay-controls=""
        // Space is the overlays' skip, never a press of the focused button (no second toggle).
        onKeyDown={e => {
          if ((e.key === ' ' || e.code === 'Space') && e.target instanceof HTMLButtonElement) e.preventDefault();
        }}
      >
        <div className="mx-auto max-w-5xl rounded-card-sm border border-line bg-surface/90 backdrop-blur-md shadow-card px-3 pt-2.5 pb-2 text-ink">
          {/* Scrubber: gaps shaded when skipped, lot markers coloured by outcome */}
          <div className="relative h-6 pointer-coarse:h-11 select-none" data-replay-scrubber="">
            <div className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-line overflow-hidden">
              {skipGaps &&
                gaps.map(g => (
                  <div key={g.from} className="absolute inset-y-0 bg-bg/70" style={{ left: pct(g.from), width: `calc(${pct(g.to)} - ${pct(g.from)})` }} />
                ))}
              <div className="absolute inset-y-0 left-0 bg-accent/70" style={{ width: pct(t) }} />
            </div>
            {tl.lots.map(l => (
              <span
                key={l.n}
                className={`absolute top-1/2 h-3 w-[3px] -translate-x-1/2 -translate-y-1/2 rounded-full ${OUTCOME_CLASS[l.outcome]} ${lot?.n === l.n ? 'h-4 ring-2 ring-ink/40' : 'opacity-80'}`}
                style={{ left: pct(l.start) }}
                title={`Lot ${l.n}: ${players.get(l.player_id)?.full_name ?? ''}`}
                aria-hidden
              />
            ))}
            <span
              className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-ink border-2 border-surface shadow pointer-events-none"
              style={{ left: pct(t) }}
              aria-hidden
            />
            <input
              type="range"
              min={0}
              max={tl.duration}
              step={250}
              value={Math.round(t)}
              onChange={e => seek(Number(e.target.value))}
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
              aria-label="Seek"
              aria-valuetext={`${fmtClock(t)} of ${fmtClock(tl.duration)}${lot ? `, lot ${lot.n}` : ''}`}
            />
          </div>

          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-2">
            <div className="flex items-center gap-1">
              <IconButton label="Previous lot" onClick={prevLot}>
                <SkipBack size={18} />
              </IconButton>
              <IconButton label={playing ? 'Pause' : 'Play'} onClick={started ? toggle : start} primary>
                {playing ? <Pause size={20} fill="currentColor" /> : <Play size={20} fill="currentColor" />}
              </IconButton>
              <IconButton label="Next lot" onClick={nextLot}>
                <SkipForward size={18} />
              </IconButton>
            </div>

            <div className="min-w-0 flex-1 leading-tight" aria-live="polite">
              <div className="font-mono text-[10px] uppercase tracking-widest text-muted" data-replay-now="">
                {lot ? `Now playing · Lot ${lot.n} / ${total}` : `${total} lots`}
              </div>
              <div className="truncate text-sm font-semibold">{lotPlayer?.full_name ?? tournament.name}</div>
            </div>

            <span className="font-mono text-xs tabular-nums text-muted">
              {fmtClock(t)} / {fmtClock(tl.duration)}
            </span>

            <div className="flex items-center gap-1" role="group" aria-label="Speed">
              {REPLAY_SPEEDS.map(s => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setSpeed(s)}
                  aria-pressed={speed === s}
                  className={`h-8 min-w-9 pointer-coarse:h-11 pointer-coarse:min-w-11 rounded-card-sm px-2 font-mono text-xs font-bold border transition-colors ${speed === s ? 'bg-ink text-bg border-ink' : 'border-line text-ink hover:border-ink'}`}
                >
                  {s}×
                </button>
              ))}
              <button
                type="button"
                onClick={() => setSkipGaps(!skipGaps)}
                aria-pressed={skipGaps}
                title="Skip the dead time between lots"
                className={`h-8 pointer-coarse:h-11 rounded-card-sm px-2 inline-flex items-center gap-1 font-mono text-[11px] font-bold uppercase tracking-wide border transition-colors ${skipGaps ? 'bg-ink text-bg border-ink' : 'border-line text-ink hover:border-ink'}`}
              >
                <ChevronsRight size={14} aria-hidden />
                Skip gaps
              </button>
            </div>

            <button
              type="button"
              onClick={share}
              className="h-8 pointer-coarse:h-11 rounded-card-sm px-2.5 inline-flex items-center gap-1.5 text-xs font-bold border border-line hover:border-ink"
              data-action="share-moment"
            >
              {copied ? <Check size={15} aria-hidden /> : <Share2 size={15} aria-hidden />}
              {copied ? 'Copied' : 'Share'}
            </button>
          </div>
        </div>
      </div>
    </>
  );
};

const IconButton: React.FC<{ label: string; onClick: () => void; primary?: boolean; children: React.ReactNode }> = ({ label, onClick, primary, children }) => (
  <button
    type="button"
    onClick={onClick}
    aria-label={label}
    title={label}
    className={`inline-flex items-center justify-center rounded-full transition-colors ${primary ? 'h-10 w-10 pointer-coarse:h-12 pointer-coarse:w-12 bg-accent text-accent-ink hover:brightness-110' : 'h-8 w-8 pointer-coarse:h-11 pointer-coarse:w-11 text-ink hover:bg-line/60'}`}
  >
    {children}
  </button>
);

export default ReplayPage;
