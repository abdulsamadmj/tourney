import React from 'react';
import type { SoundPad } from '@/lib/soundboard/types';
import { PAD_COLORS } from './config';

export interface PadTileProps {
  pad: SoundPad;
  index: number;
  /** Play mode: the press is in progress / just happened. */
  playing?: boolean;
  /** Edit mode: this pad is open in the editor. */
  selected?: boolean;
  size?: 'play' | 'edit';
  onPress: () => void;
}

/**
 * One soundboard pad: emoji, label, colour and hotkey badge. Colours are mixed into the theme's
 * surface, so a pad reads in light and dark themes alike.
 */
export const PadTile: React.FC<PadTileProps> = ({ pad, index, playing = false, selected = false, size = 'play', onPress }) => {
  const color = pad.color || PAD_COLORS[index % PAD_COLORS.length];
  const play = size === 'play';
  return (
    <button
      type="button"
      onClick={onPress}
      aria-pressed={play ? undefined : selected}
      aria-label={play ? `Play ${pad.label}${pad.hotkey ? ` (key ${pad.hotkey.toUpperCase()})` : ''}` : `Edit ${pad.label}`}
      data-pad={pad.id}
      data-playing={playing ? '' : undefined}
      className={`group relative flex min-w-0 touch-manipulation select-none flex-col items-center justify-center gap-1.5 overflow-hidden rounded-card border-2 px-2 text-center text-ink transition-[transform,box-shadow] duration-100 ease-snap active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink ${
        play ? 'min-h-[108px] pb-3 pt-2 sm:min-h-[150px] xl:min-h-[168px]' : 'min-h-[84px] pb-2.5 pt-1.5'
      }`}
      style={
        {
          '--pad': color,
          background: `color-mix(in srgb, var(--pad) ${playing ? 38 : 18}%, var(--surface))`,
          borderColor: selected || playing ? 'var(--pad)' : 'color-mix(in srgb, var(--pad) 45%, var(--line))',
          boxShadow: playing ? '0 0 0 3px color-mix(in srgb, var(--pad) 45%, transparent)' : selected ? '0 0 0 2px var(--ink)' : undefined,
        } as React.CSSProperties
      }
    >
      {pad.hotkey && (
        <kbd className="absolute right-1.5 top-1.5 min-w-[1.4rem] rounded-card-sm border border-line bg-bg/80 px-1 py-0.5 font-mono text-[11px] font-semibold uppercase leading-none text-muted">
          {pad.hotkey}
        </kbd>
      )}
      {playing && (
        <span className="absolute left-2 top-2 flex items-center gap-1 font-mono text-[9.5px] uppercase tracking-widest text-ink" aria-live="polite">
          <span className="relative flex h-2 w-2">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full opacity-75" style={{ background: 'var(--pad)' }} />
            <span className="relative inline-flex h-2 w-2 rounded-full" style={{ background: 'var(--pad)' }} />
          </span>
          Playing
        </span>
      )}
      <span aria-hidden className={`leading-none ${play ? 'text-[34px] sm:text-[42px]' : 'text-[26px]'}`}>
        {pad.emoji || '🔊'}
      </span>
      <span className={`line-clamp-2 w-full break-words font-display font-bold uppercase leading-tight ${play ? 'text-[13px] sm:text-[15px]' : 'text-[11.5px]'}`}>
        {pad.label}
      </span>
      <span aria-hidden className="absolute inset-x-0 bottom-0 h-1.5" style={{ background: 'var(--pad)' }} />
    </button>
  );
};
