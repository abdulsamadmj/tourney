import React, { useEffect, useId, useRef, useState } from 'react';
import { Mic, MicOff } from 'lucide-react';
import { haptic } from '@/lib/haptics';
import { announcerEngine } from './engine';
import { useAnnouncerState } from './useAnnouncer';
import { KOKORO_VOICES } from './neural/protocol';

export interface NarratorToggleProps {
  className?: string;
  /** Where the settings popover opens. Default 'down'. */
  placement?: 'down' | 'up';
  /** Button size in px. Default 28. */
  size?: number;
  /** Show a text label next to the icon ("Narrator"). */
  label?: boolean;
}

const LONG_PRESS_MS = 450;
export const TEST_LINE = 'Lot one, Marcus Vance. We open at fifty.';

/**
 * Auctioneer narrator toggle (sits next to the SoundToggle): click turns the narrator on / off
 * for this screen; hover (mouse), focus or long-press (touch) opens a popover with the on/off
 * switch, a voice picker (English voices, best male first), the "Read the room" and "Pitch lift"
 * switches (narration follows the bidding's intensity) and a "Test voice" button.
 * Semantic tokens only. Renders nothing when the browser has no speech synthesis.
 */
export const NarratorToggle: React.FC<NarratorToggleProps> = ({ className = '', placement = 'down', size = 28, label = false }) => {
  const st = useAnnouncerState();
  const engine = announcerEngine();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const press = useRef<number | null>(null);
  const suppressClick = useRef(false);
  const closeTimer = useRef<number | null>(null);
  const selectId = useId();
  const neuralId = useId();
  const roomId = useId();
  const liftId = useId();

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  useEffect(
    () => () => {
      if (press.current) window.clearTimeout(press.current);
      if (closeTimer.current) window.clearTimeout(closeTimer.current);
    },
    []
  );

  if (!st.supported) return null;

  const on = st.on;
  const loading = st.neural && st.neuralStatus?.state === 'loading';
  const pct = Math.round((st.neuralStatus?.progress ?? 0) * 100);
  const Icon = on ? Mic : MicOff;
  const title = `Narrator on/off (${on ? 'on' : 'off'}: ${st.status})`;

  const toggle = () => {
    engine.setOn(!on);
    haptic('tap');
  };

  const onClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (suppressClick.current) {
      suppressClick.current = false;
      return;
    }
    toggle();
  };

  const hoverOpen = (e: React.PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    if (closeTimer.current) window.clearTimeout(closeTimer.current);
    setOpen(true);
  };
  const hoverClose = (e: React.PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    if (closeTimer.current) window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => setOpen(false), 220);
  };

  const row = 'flex items-center justify-between rounded-card-sm border border-line px-2 py-1.5 font-mono text-[10px] uppercase tracking-widest text-muted hover:text-ink cursor-pointer';

  return (
    <div
      ref={wrap}
      className={`relative inline-flex ${className}`}
      onPointerEnter={hoverOpen}
      onPointerLeave={hoverClose}
      onFocus={() => setOpen(true)}
      onBlur={e => {
        if (!wrap.current?.contains(e.relatedTarget as Node)) setOpen(false);
      }}
      onClick={e => e.stopPropagation()}
      data-narrator-toggle=""
    >
      <button
        type="button"
        onClick={onClick}
        onPointerDown={e => {
          if (e.pointerType === 'mouse') return;
          press.current = window.setTimeout(() => {
            press.current = null;
            suppressClick.current = true;
            setOpen(true);
            haptic('tap');
          }, LONG_PRESS_MS);
        }}
        onPointerUp={() => {
          if (press.current) window.clearTimeout(press.current);
          press.current = null;
        }}
        onPointerCancel={() => {
          if (press.current) window.clearTimeout(press.current);
          press.current = null;
        }}
        onContextMenu={e => e.preventDefault()}
        aria-pressed={on}
        aria-label={title}
        title={title}
        className={`relative inline-flex shrink-0 cursor-pointer select-none items-center justify-center gap-1.5 rounded-card-sm border border-line bg-surface/80 text-muted transition-colors hover:border-ink hover:text-ink focus-visible:text-ink touch-manipulation ${
          label ? 'px-2 font-mono text-[10px] uppercase tracking-widest' : ''
        }`}
        style={{ height: size, minWidth: size }}
      >
        <Icon aria-hidden style={{ width: Math.round(size * 0.55), height: Math.round(size * 0.55) }} strokeWidth={2} className={on ? 'text-ink' : ''} />
        {label && <span>{on ? 'Voice' : 'No voice'}</span>}
        {on && loading && <ProgressRing size={size} pct={pct} />}
      </button>

      {open && (
        <div
          className={`absolute right-0 z-[90] ${placement === 'up' ? 'bottom-full pb-1.5' : 'top-full pt-1.5'}`}
          onPointerEnter={hoverOpen}
          onPointerLeave={hoverClose}
        >
          <div role="group" aria-label="Narrator settings" className="flex w-56 flex-col gap-2 rounded-card-sm border border-line bg-surface p-2.5 text-ink shadow-card">
            <button type="button" aria-pressed={on} onClick={toggle} className={row}>
              <span>Narrator</span>
              <span className={on ? 'text-ink' : ''}>{on ? 'On' : 'Off'}</span>
            </button>
            <p className="font-mono text-[10px] uppercase tracking-widest text-muted" aria-live="polite" data-narrator-status="">
              {st.status}
            </p>
            {loading && (
              <div className="h-1 w-full overflow-hidden rounded-full bg-surface-2" aria-hidden>
                <div className="h-full origin-left bg-accent transition-transform duration-200" style={{ transform: `scaleX(${pct / 100})` }} />
              </div>
            )}
            {st.neural && (
              <div className="flex flex-col gap-1">
                <label htmlFor={neuralId} className="font-mono text-[10px] uppercase tracking-widest text-muted">
                  Neural voice
                </label>
                <select
                  id={neuralId}
                  className="tf-input w-full rounded-card-sm border border-line bg-surface-2 px-1.5 py-1 font-body text-xs text-ink"
                  value={st.neuralVoice}
                  onChange={e => engine.setPref({ neuralVoice: e.target.value })}
                >
                  {KOKORO_VOICES.map(v => (
                    <option key={v.id} value={v.id}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <button type="button" aria-pressed={st.neural} onClick={() => engine.setPref({ neural: !st.neural })} className={row}>
              <span>Neural voice</span>
              <span className={st.neural ? 'text-ink' : ''}>{st.neural ? 'On' : 'Off'}</span>
            </button>
            <button
              type="button"
              aria-pressed={st.fallback}
              onClick={() => engine.setPref({ fallback: !st.fallback })}
              className={row}
              title="Browser voice while the neural voice loads or if it fails"
            >
              <span>Fallback voice</span>
              <span className={st.fallback ? 'text-ink' : ''}>{st.fallback ? 'On' : 'Off'}</span>
            </button>
            {st.fallback && (
            <div className="flex flex-col gap-1">
              <label htmlFor={selectId} className="font-mono text-[10px] uppercase tracking-widest text-muted">
                {st.neural ? 'Fallback browser voice' : 'Browser voice'}
              </label>
              <select
                id={selectId}
                className="tf-input w-full rounded-card-sm border border-line bg-surface-2 px-1.5 py-1 font-body text-xs text-ink"
                value={st.chosenVoice ?? ''}
                onChange={e => engine.setPref({ voice: e.target.value || null })}
              >
                <option value="">Auto{st.voice && !st.chosenVoice ? ` (${shortName(st.voice)})` : ''}</option>
                {st.voices.map(v => (
                  <option key={v.name} value={v.name}>
                    {shortName(v.name)} · {v.lang}
                  </option>
                ))}
              </select>
            </div>
            )}
            <div className="flex flex-col gap-1" data-narrator-intensity="">
              <button
                type="button"
                aria-pressed={st.intensity}
                aria-describedby={roomId}
                disabled={st.intensityForced}
                onClick={() => engine.setPref({ intensity: !st.intensity })}
                className={`${row} ${st.intensityForced ? 'cursor-not-allowed opacity-60' : ''}`}
              >
                <span>Read the room</span>
                <span className={st.intensity ? 'text-ink' : ''}>{st.intensity ? 'On' : 'Off'}</span>
              </button>
              <p id={roomId} className="font-body text-[11px] leading-snug text-muted">
                {st.intensity
                  ? 'The voice follows the bidding: calls get shorter and sharper in a fight, and relax when the room goes quiet.'
                  : 'One steady delivery for every bid, whatever the competition.'}
              </p>
              <button
                type="button"
                aria-pressed={st.pitchLift}
                aria-describedby={liftId}
                disabled={!st.intensity}
                onClick={() => engine.setPref({ pitchLift: !st.pitchLift })}
                className={`${row} ${st.intensity ? '' : 'cursor-not-allowed opacity-60'}`}
              >
                <span>Pitch lift</span>
                <span className={st.pitchLift && st.intensity ? 'text-ink' : ''}>{st.pitchLift ? 'On' : 'Off'}</span>
              </button>
              <p id={liftId} className="font-body text-[11px] leading-snug text-muted">
                {st.pitchLift
                  ? 'The voice rises up to a semitone at the peak of a fight. Switch off to keep the pitch fixed.'
                  : 'The pitch stays fixed; only the pace and the words change.'}
                {!st.intensity && ' (Needs Read the room.)'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => engine.test(TEST_LINE)}
              className="rounded-card-sm border border-line bg-surface-2 px-2 py-1.5 font-mono text-[10px] uppercase tracking-widest text-ink hover:border-accent cursor-pointer"
            >
              Test voice
            </button>
            {st.forced && <p className="font-mono text-[9px] uppercase tracking-widest text-muted">On/off set by ?narrate for this page</p>}
            {st.fallbackForced && <p className="font-mono text-[9px] uppercase tracking-widest text-muted">Fallback set by ?narrator-fallback</p>}
            {st.intensityForced && <p className="font-mono text-[9px] uppercase tracking-widest text-muted">Read the room set by ?intensity for this page</p>}
          </div>
        </div>
      )}
    </div>
  );
};

/** Thin ring around the button showing the neural voice download (0..100). */
const ProgressRing: React.FC<{ size: number; pct: number }> = ({ size, pct }) => {
  const r = size / 2 - 1.5;
  const c = 2 * Math.PI * r;
  return (
    <svg aria-hidden className="pointer-events-none absolute inset-0 -rotate-90" width={size} height={size} viewBox={`0 0 ${size} ${size}`} data-narrator-progress={pct}>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--line)" strokeWidth={2} />
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--accent)" strokeWidth={2} strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - Math.max(0.03, pct / 100))} />
    </svg>
  );
};

/** "Daniel (English (UK))" → "Daniel". */
function shortName(name: string): string {
  return name.replace(/\s*\(English.*$/i, '').replace(/\s*-\s*English.*$/i, '');
}

export default NarratorToggle;
