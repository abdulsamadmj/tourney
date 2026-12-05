import React, { useEffect, useState } from 'react';
import { dataService } from '@/lib/supabase/dataService';
import { useToast } from '@/components/ui/Toast';
import {
  BID_RESET_SECONDS_DEFAULT,
  BID_RESET_SECONDS_MAX,
  BID_RESET_SECONDS_MIN,
  TIMER_SECONDS_DEFAULT,
  TIMER_SECONDS_MAX,
  TIMER_SECONDS_MIN,
} from '@/lib/tournament/limits';

type Field = 'timer_seconds' | 'bid_reset_seconds';
const RANGE: Record<Field, [number, number]> = {
  timer_seconds: [TIMER_SECONDS_MIN, TIMER_SECONDS_MAX],
  bid_reset_seconds: [BID_RESET_SECONDS_MIN, BID_RESET_SECONDS_MAX],
};

/**
 * The bid clock, editable in the console: the opening clock (a new player in the ring) and the
 * clock after each bid. Saved on Enter or when the field loses focus; every screen picks it up live.
 */
export const ClockSettings: React.FC<{ tournamentId: string; opening: number | null; afterBid: number | null }> = ({ tournamentId, opening, afterBid }) => {
  const { success, error } = useToast();
  const saved: Record<Field, number> = {
    timer_seconds: opening || TIMER_SECONDS_DEFAULT,
    bid_reset_seconds: afterBid || BID_RESET_SECONDS_DEFAULT,
  };
  const [text, setText] = useState<Record<Field, string>>({ timer_seconds: String(saved.timer_seconds), bid_reset_seconds: String(saved.bid_reset_seconds) });
  const [busy, setBusy] = useState(false);
  // Follow changes made elsewhere (the Settings page, another console), unless being edited.
  const [editing, setEditing] = useState<Field | null>(null);
  useEffect(() => {
    if (editing !== 'timer_seconds') setText(t => ({ ...t, timer_seconds: String(saved.timer_seconds) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved.timer_seconds]);
  useEffect(() => {
    if (editing !== 'bid_reset_seconds') setText(t => ({ ...t, bid_reset_seconds: String(saved.bid_reset_seconds) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved.bid_reset_seconds]);

  const commit = async (field: Field) => {
    setEditing(null);
    const [min, max] = RANGE[field];
    const n = Math.round(Number(text[field]));
    if (!Number.isFinite(n) || text[field].trim() === '') {
      setText(t => ({ ...t, [field]: String(saved[field]) }));
      return;
    }
    const v = Math.min(max, Math.max(min, n));
    setText(t => ({ ...t, [field]: String(v) }));
    if (v === saved[field] || !tournamentId) return;
    try {
      setBusy(true);
      await dataService.updateTournamentSettings(tournamentId, { [field]: v });
      success('Bid clock saved', field === 'timer_seconds' ? `New players open with ${v}s on the clock.` : `Each bid resets the clock to ${v}s.`);
    } catch (e: unknown) {
      error('Could not save the bid clock', e instanceof Error ? e.message : String(e));
      setText(t => ({ ...t, [field]: String(saved[field]) }));
    } finally {
      setBusy(false);
    }
  };

  const input = (field: Field, label: string, title: string) => (
    <label className="flex min-w-0 items-center gap-1.5 font-mono text-[10px] uppercase tracking-widest text-muted" title={title}>
      {label}
      <input
        type="number"
        inputMode="numeric"
        min={RANGE[field][0]}
        max={RANGE[field][1]}
        step={1}
        value={text[field]}
        disabled={busy}
        onFocus={() => setEditing(field)}
        onChange={e => setText(t => ({ ...t, [field]: e.target.value }))}
        onBlur={() => void commit(field)}
        onKeyDown={e => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') {
            setText(t => ({ ...t, [field]: String(saved[field]) }));
            setEditing(null);
            (e.target as HTMLInputElement).blur();
          }
        }}
        className="tf-input !min-h-0 w-[3.6rem] !px-1.5 !py-1 text-center font-mono text-[13px] tabular-nums"
        aria-label={title}
        data-testid={`clock-${field}`}
      />
      <span aria-hidden>s</span>
    </label>
  );

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5" role="group" aria-label="Bid clock">
      <span className="font-mono text-[10px] uppercase tracking-widest text-muted">Clock</span>
      {input('timer_seconds', 'Open', `Seconds on the clock when a player enters the ring (${TIMER_SECONDS_MIN}-${TIMER_SECONDS_MAX})`)}
      {input('bid_reset_seconds', 'After bid', `Seconds the clock resets to after each bid (${BID_RESET_SECONDS_MIN}-${BID_RESET_SECONDS_MAX})`)}
    </div>
  );
};
