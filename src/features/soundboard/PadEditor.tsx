import React from 'react';
import { ChevronLeft, ChevronRight, Pause, Play, Trash2 } from 'lucide-react';
import { PAD_LABEL_MAX, type PadHotkey, type SoundPad } from '@/lib/soundboard/types';
import { PAD_COLORS, PAD_EMOJIS, PAD_EMOJI_MAX, isPadHotkey } from './config';

export interface PadEditorProps {
  pad: SoundPad;
  index: number;
  count: number;
  /** Keys this pad may take (free ones plus its own). */
  hotkeys: PadHotkey[];
  previewing: boolean;
  onChange: (patch: Partial<Omit<SoundPad, 'id'>>) => void;
  onMove: (dir: -1 | 1) => void;
  onDelete: () => void;
  onPreview: () => void;
}

const fieldLabel = 'tf-label mb-1.5 block';

/** Edit one pad: label, emoji, colour, hotkey, gain; move, preview, delete. */
export const PadEditor: React.FC<PadEditorProps> = ({ pad, index, count, hotkeys, previewing, onChange, onMove, onDelete, onPreview }) => {
  const color = pad.color || PAD_COLORS[index % PAD_COLORS.length];
  const gainPct = Math.round((pad.gain ?? 1) * 100);
  return (
    <div className="flex flex-col gap-4 p-4" data-testid="pad-editor">
      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <label className="block">
          <span className={fieldLabel}>Label</span>
          <input
            className="tf-input w-full"
            value={pad.label}
            maxLength={PAD_LABEL_MAX}
            onChange={e => onChange({ label: e.target.value })}
            aria-label="Pad label"
          />
        </label>
        <label className="block">
          <span className={fieldLabel}>Hotkey</span>
          <select
            className="tf-input w-full font-mono uppercase"
            value={pad.hotkey ?? ''}
            onChange={e => onChange({ hotkey: isPadHotkey(e.target.value) ? e.target.value : null })}
            aria-label="Pad hotkey"
          >
            <option value="">None</option>
            {hotkeys.map(k => (
              <option key={k} value={k}>
                {k.toUpperCase()}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div>
        <span className={fieldLabel}>Emoji</span>
        <div className="flex flex-wrap items-center gap-1.5">
          {PAD_EMOJIS.map(e => (
            <button
              key={e}
              type="button"
              onClick={() => onChange({ emoji: e })}
              aria-pressed={pad.emoji === e}
              aria-label={`Emoji ${e}`}
              className={`flex h-9 w-9 items-center justify-center rounded-card-sm border text-[20px] leading-none ${
                pad.emoji === e ? 'border-ink bg-surface-2' : 'border-line hover:border-muted'
              }`}
            >
              {e}
            </button>
          ))}
          <input
            className="tf-input !h-9 w-20 text-center text-[18px]"
            value={pad.emoji ?? ''}
            maxLength={PAD_EMOJI_MAX}
            placeholder="🙂"
            onChange={e => onChange({ emoji: e.target.value.trim() || null })}
            aria-label="Custom emoji"
          />
        </div>
      </div>

      <div>
        <span className={fieldLabel}>Colour</span>
        <div className="flex flex-wrap items-center gap-1.5">
          {PAD_COLORS.map(c => (
            <button
              key={c}
              type="button"
              onClick={() => onChange({ color: c })}
              aria-pressed={color === c}
              aria-label={`Colour ${c}`}
              className={`h-9 w-9 rounded-card-sm border-2 ${color === c ? 'border-ink' : 'border-transparent'}`}
              style={{ background: c, boxShadow: color === c ? 'inset 0 0 0 2px var(--surface)' : undefined }}
            />
          ))}
          <label className="flex h-9 cursor-pointer items-center gap-2 rounded-card-sm border border-line px-2 font-mono text-[11px] uppercase text-muted hover:border-muted">
            <input
              type="color"
              value={color}
              onChange={e => onChange({ color: e.target.value.toLowerCase() })}
              className="h-6 w-6 cursor-pointer border-0 bg-transparent p-0"
              aria-label="Custom colour"
            />
            {color}
          </label>
        </div>
      </div>

      <label className="block">
        <span className={`${fieldLabel} flex items-center justify-between`}>
          <span>Pad gain</span>
          <span className="font-mono normal-case tracking-normal text-ink">{gainPct}%</span>
        </span>
        <input
          type="range"
          min={0}
          max={100}
          step={5}
          value={gainPct}
          onChange={e => onChange({ gain: Number(e.target.value) / 100 })}
          className="w-full"
          style={{ accentColor: 'var(--accent)' }}
          aria-label="Pad gain"
        />
      </label>

      {pad.source && (
        <p className="truncate font-mono text-[11px] text-muted" title={pad.source}>
          Source: {pad.source}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
        <button type="button" className="tf-btn tf-btn-sm" onClick={onPreview} aria-label={previewing ? 'Stop preview' : 'Preview on this device'}>
          {previewing ? <Pause /> : <Play />}
          {previewing ? 'Stop' : 'Preview'}
        </button>
        <span className="flex items-center gap-1">
          <button type="button" className="tf-btn tf-btn-quiet tf-btn-sm !px-2" onClick={() => onMove(-1)} disabled={index === 0} title="Move left" aria-label="Move left">
            <ChevronLeft />
          </button>
          <span className="font-mono text-[11px] tabular-nums text-muted">
            {index + 1}/{count}
          </span>
          <button type="button" className="tf-btn tf-btn-quiet tf-btn-sm !px-2" onClick={() => onMove(1)} disabled={index >= count - 1} title="Move right" aria-label="Move right">
            <ChevronRight />
          </button>
        </span>
        <button type="button" className="tf-btn tf-btn-danger tf-btn-sm ml-auto" onClick={onDelete}>
          <Trash2 />
          Delete
        </button>
      </div>
    </div>
  );
};
