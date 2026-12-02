import React, { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { Volume1, Volume2, VolumeX } from 'lucide-react';
import { canVibrate, hapticsEnabled, haptic, setHapticsEnabled, subscribeHaptics } from '@/lib/haptics';
import { sfxEngine } from './engine';
import { defaultSfxPack, playSfx } from './defaultPack';
import { useSfxState } from './useSfx';

export interface SoundToggleProps {
  className?: string;
  /** Where the volume popover opens. Default 'down'. */
  placement?: 'down' | 'up';
  /** Button size in px. Default 28. */
  size?: number;
  /** Show a text label next to the icon ("Sound"). */
  label?: boolean;
}

const LONG_PRESS_MS = 450;

/**
 * Compact speaker toggle: click mutes / unmutes; hover (mouse), focus or long-press (touch)
 * opens a volume slider, plus a vibration switch on devices that can vibrate.
 * Uses semantic tokens only.
 */
export const SoundToggle: React.FC<SoundToggleProps> = ({ className = '', placement = 'down', size = 28, label = false }) => {
  const sfx = useSfxState();
  const engine = sfxEngine();
  const vibes = useSyncExternalStore(subscribeHaptics, hapticsEnabled, () => true);
  const showVibes = canVibrate();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const press = useRef<number | null>(null);
  const suppressClick = useRef(false);
  const closeTimer = useRef<number | null>(null);
  const sliderId = useId();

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

  const on = sfx.on;
  const pending = on && !sfx.unlocked;
  const Icon = !on || sfx.volume === 0 ? VolumeX : sfx.volume < 0.45 ? Volume1 : Volume2;

  const confirm = () => window.setTimeout(() => playSfx(defaultSfxPack, 'uiTap'), 30);

  const onClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (suppressClick.current) {
      suppressClick.current = false;
      return;
    }
    // The press that unlocked audio was "turn sound on", not "mute".
    if (on && engine.unlockedAt && Date.now() - engine.unlockedAt < 900) {
      confirm();
      return;
    }
    engine.unlock();
    engine.setPref({ on: !on, volume: !on && sfx.volume === 0 ? 0.6 : sfx.volume });
    if (!on) confirm();
    haptic('tap');
  };

  const title = !sfx.available ? 'Sound unavailable' : pending ? 'Sound on: tap to enable' : on ? 'Mute sound' : 'Turn sound on';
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
      data-sound-toggle=""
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
        disabled={!sfx.available}
        aria-pressed={on}
        aria-label={title}
        title={title}
        className={`relative inline-flex shrink-0 cursor-pointer select-none items-center justify-center gap-1.5 rounded-card-sm border border-line bg-surface/80 text-muted transition-colors hover:border-ink hover:text-ink focus-visible:text-ink disabled:cursor-not-allowed disabled:opacity-40 touch-manipulation ${
          label ? 'px-2 font-mono text-[10px] uppercase tracking-widest' : ''
        }`}
        style={{ height: size, minWidth: size }}
      >
        <Icon aria-hidden style={{ width: Math.round(size * 0.55), height: Math.round(size * 0.55) }} strokeWidth={2} className={on ? 'text-ink' : ''} />
        {label && <span>{on ? 'Sound' : 'Muted'}</span>}
        {pending && <span aria-hidden className="absolute right-[3px] top-[3px] h-1.5 w-1.5 rounded-full bg-accent" />}
      </button>

      {open && sfx.available && (
        <div
          className={`absolute right-0 z-[90] ${placement === 'up' ? 'bottom-full pb-1.5' : 'top-full pt-1.5'}`}
          onPointerEnter={hoverOpen}
          onPointerLeave={hoverClose}
        >
          <div
            role="group"
            aria-label="Sound settings"
            className="flex w-44 flex-col gap-2 rounded-card-sm border border-line bg-surface p-2.5 text-ink shadow-card"
          >
            <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-widest text-muted">
              <label htmlFor={sliderId}>Volume</label>
              <span className="tabular-nums text-ink">{on ? Math.round(sfx.volume * 100) : 0}</span>
            </div>
            <input
              id={sliderId}
              type="range"
              min={0}
              max={100}
              step={5}
              value={on ? Math.round(sfx.volume * 100) : 0}
              onChange={e => {
                const v = Number(e.target.value) / 100;
                engine.unlock();
                engine.setPref({ on: v > 0, volume: v > 0 ? v : sfx.volume });
              }}
              onPointerUp={() => playSfx(defaultSfxPack, 'uiTap')}
              onKeyUp={() => playSfx(defaultSfxPack, 'uiTap')}
              className="h-4 w-full cursor-pointer [accent-color:var(--accent)]"
              aria-valuetext={`${Math.round(sfx.volume * 100)} percent`}
            />
            {showVibes && (
              <button
                type="button"
                aria-pressed={vibes}
                onClick={() => {
                  setHapticsEnabled(!vibes);
                  if (!vibes) window.setTimeout(() => haptic('youLead'), 0);
                }}
                className="flex items-center justify-between rounded-card-sm border border-line px-2 py-1.5 font-mono text-[10px] uppercase tracking-widest text-muted hover:text-ink"
              >
                <span>Vibration</span>
                <span className={vibes ? 'text-ink' : ''}>{vibes ? 'On' : 'Off'}</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default SoundToggle;
