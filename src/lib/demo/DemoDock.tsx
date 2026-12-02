import React, { useCallback, useEffect, useState } from 'react';
import { ThemeSwitcher } from '@/theme/ThemeSwitcher';
import { SoundToggle } from '@/lib/sfx/SoundToggle';
import { NarratorToggle } from '@/lib/announcer/NarratorToggle';
import { PUBLIC_DEMO } from '@/lib/demoFlags';
import { useOptionalTournament } from '@/features/tournament/TournamentContext';
import { DEFAULT_TOURNAMENT_ID } from './seed';
import {
  isAutopilotEnabled,
  isAutopilotRunning,
  isDemoMode,
  nominateNext,
  onAutopilotChange,
  onScenarioChange,
  resetDemo,
  runNarrationScenario,
  runningScenario,
  simulateBid,
  simulateBurst,
  simulateSell,
  simulateUnsold,
  joinAutopilot,
  setAutopilotEnabled,
  stopScenario,
  togglePause,
  wasAutopilotTurnedOff,
  type SimResult,
} from './auctionSimulator';
import { SCENARIO_IDS, buildScenario, type NarrationScenarioId } from './narrationScenarios';

function param(name: string): string | null {
  try {
    return new URLSearchParams(window.location.search).get(name);
  } catch {
    return null;
  }
}
const truthy = (v: string | null) => v === '1' || v === 'true';

export interface DemoDockProps {
  /** Hide the tiny toggle button (the ` key still works). */
  hideToggle?: boolean;
}

/**
 * Floating demo control panel (demo/offline mode only). Toggle with the ` key or the small button.
 * URL: ?dock=1 opens it, ?autopilot=1 switches the shared autopilot on for every open auction tab; the tab you are looking at drives it.
 * ?autopilot=0 switches it off. The public demo build starts it by itself unless it was switched off in this browser.
 *
 * The simulator always drives the seeded tournament, so the dock (and this tab's share of the
 * autopilot) shows only on the seeded tournament's screens; other tournaments' auction screens
 * get no dock and never drive the autopilot.
 */
export const DemoDock: React.FC<DemoDockProps> = ({ hideToggle }) => {
  const shown = useOptionalTournament()?.tournament.id;
  const enabled = isDemoMode() && (shown === undefined || shown === DEFAULT_TOURNAMENT_ID);
  const [open, setOpen] = useState(() => truthy(param('dock')));
  const [auto, setAuto] = useState(isAutopilotRunning);
  const [status, setStatus] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [scenario, setScenario] = useState<NarrationScenarioId | null>(runningScenario);

  useEffect(() => {
    if (!enabled) return;
    const off = onAutopilotChange(setAuto);
    const ap = param('autopilot');
    if (truthy(ap)) setAutopilotEnabled(true);
    else if (ap === '0' || ap === 'false') setAutopilotEnabled(false);
    // Public demo: a shared link is live at once, unless someone here switched it off.
    else if (PUBLIC_DEMO && !isAutopilotEnabled() && !wasAutopilotTurnedOff()) setAutopilotEnabled(true);
    const leave = joinAutopilot();
    return () => {
      off();
      leave();
    };
  }, [enabled]);

  useEffect(() => (enabled ? onScenarioChange(setScenario) : undefined), [enabled]);

  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '`') return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      setOpen(o => !o);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [enabled]);

  const run = useCallback(async (fn: () => Promise<SimResult> | SimResult) => {
    setBusy(true);
    try {
      const r = await fn();
      setStatus(r.message);
    } catch (e) {
      setStatus((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, []);

  const play = useCallback(async (id: NarrationScenarioId) => {
    setStatus(`${id}: starting…`);
    const r = await runNarrationScenario(id, setStatus);
    setStatus(r.message);
  }, []);

  if (!enabled) return null;

  const btn =
    'px-2.5 py-1.5 rounded-card-sm border border-line bg-surface-2 text-ink text-xs font-body font-semibold cursor-pointer hover:border-accent disabled:opacity-50 disabled:cursor-not-allowed';

  return (
    <div className="fixed bottom-3 right-3 z-[80] flex flex-col items-end gap-2 font-body" data-demo-dock="">
      {open && (
        <div
          className="w-64 max-h-[calc(100dvh-24px)] overflow-y-auto p-3 rounded-card border border-line bg-surface text-ink shadow-card flex flex-col gap-2"
          role="region"
          aria-label="Demo controls"
          onClick={e => e.stopPropagation()}
        >
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-mono uppercase tracking-wider text-muted">Demo</span>
            <NarratorToggle size={24} label className="ml-auto mr-1.5" />
            <SoundToggle size={24} label className="mr-2" />
            <button type="button" className="text-xs text-muted hover:text-ink cursor-pointer" onClick={() => setOpen(false)} aria-label="Close demo dock">
              ✕
            </button>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <button type="button" className={btn} disabled={busy} onClick={() => run(simulateBid)}>Bid</button>
            <button type="button" className={btn} disabled={busy} onClick={() => run(() => simulateBurst(3))}>Burst ×3</button>
            <button type="button" className={btn} disabled={busy} onClick={() => run(simulateSell)}>Sell</button>
            <button type="button" className={btn} disabled={busy} onClick={() => run(simulateUnsold)}>Unsold</button>
            <button type="button" className={btn} disabled={busy} onClick={() => run(nominateNext)}>Next player</button>
            <button type="button" className={btn} disabled={busy} onClick={() => run(togglePause)}>Pause / resume</button>
            <button type="button" className={btn} disabled={busy} onClick={() => run(resetDemo)}>Reset demo</button>
          </div>
          <div className="flex flex-col gap-1.5" role="group" aria-label="Narration scenarios">
            <span className="text-[10px] font-mono uppercase tracking-wider text-muted">Narration scenarios</span>
            <div className="grid grid-cols-4 gap-1.5">
              {SCENARIO_IDS.map(id => (
                <button
                  key={id}
                  type="button"
                  className={btn}
                  disabled={busy || scenario != null}
                  title={buildScenario(id, { startingBid: 50, increment: 10, record: null }).hears}
                  onClick={() => void play(id)}
                  data-scenario={id}
                >
                  {buildScenario(id, { startingBid: 50, increment: 10, record: null }).label}
                </button>
              ))}
            </div>
            {scenario && (
              <button type="button" className={btn} onClick={stopScenario}>
                Stop {scenario}
              </button>
            )}
          </div>
          <button
            type="button"
            aria-pressed={auto}
            onClick={() => setAutopilotEnabled(!auto)}
            className={`px-2.5 py-1.5 rounded-card-sm border text-xs font-semibold cursor-pointer ${
              auto ? 'bg-accent text-accent-ink border-accent' : 'bg-surface-2 text-ink border-line hover:border-accent'
            }`}
          >
            Autopilot: {auto ? 'ON' : 'OFF'}
          </button>
          <ThemeSwitcher layout="list" />
          <p className="min-h-4 text-[11px] font-mono text-muted truncate" aria-live="polite">{status}</p>
        </div>
      )}
      {!hideToggle && (
        <button
          type="button"
          onClick={() => setOpen(o => !o)}
          className="w-7 h-7 rounded-full border border-line bg-surface text-muted text-[11px] font-mono opacity-0 hover:opacity-100 focus-visible:opacity-100 cursor-pointer"
          title="Demo controls (`)"
          aria-label="Toggle demo controls"
          aria-expanded={open}
        >
          {auto ? '▶' : '`'}
        </button>
      )}
    </div>
  );
};
