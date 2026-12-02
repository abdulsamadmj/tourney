import React, { useCallback, useEffect, useRef, useState } from 'react';

export const HOLD_MS = 600;

export interface HoldControl {
  holding: boolean;
  start: () => void;
  cancel: () => void;
}

/**
 * Press-and-hold controller (spec 0.7): `onComplete` fires after `ms` of continuous hold.
 * Shared by pointer and keyboard so `S` held and a held mouse press drive the same fill.
 */
export function useHold(onComplete: () => void, disabled = false, ms = HOLD_MS): HoldControl {
  const [holding, setHolding] = useState(false);
  const timer = useRef<number | null>(null);
  const cb = useRef(onComplete);
  cb.current = onComplete;

  const cancel = useCallback(() => {
    if (timer.current != null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
    setHolding(false);
  }, []);

  const start = useCallback(() => {
    if (disabled || timer.current != null) return;
    setHolding(true);
    timer.current = window.setTimeout(() => {
      timer.current = null;
      setHolding(false);
      cb.current();
    }, ms);
  }, [disabled, ms]);

  useEffect(() => {
    if (disabled) cancel();
  }, [disabled, cancel]);
  useEffect(() => cancel, [cancel]);

  return { holding, start, cancel };
}

export type ConsoleTone = 'accent' | 'danger' | 'quiet';

const toneClass: Record<ConsoleTone, string> = {
  accent: 'tf-btn tf-btn-primary',
  danger: 'tf-btn tf-btn-danger',
  quiet: 'tf-btn',
};

/** Key hint chip in --font-mono. */
export const KeyHint: React.FC<{ k: string; className?: string }> = ({ k, className = '' }) => (
  <kbd
    className={`inline-flex min-w-[1.5em] items-center justify-center rounded-[3px] border border-current px-1 font-mono text-[10px] font-bold leading-[1.5] opacity-70 ${className}`}
    aria-hidden
  >
    {k}
  </kbd>
);

export interface ConsoleButtonProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  tone?: ConsoleTone;
  label: React.ReactNode;
  sub?: React.ReactNode;
  keyHint?: string;
  /** Extra classes for the label line (e.g. a larger size on the main controls). */
  labelClass?: string;
}

const base =
  'relative isolate h-auto min-h-0 min-w-0 justify-between overflow-hidden px-3 text-left select-none';

/** Plain operator button with optional key hint. */
export const ConsoleButton: React.FC<ConsoleButtonProps> = ({
  tone = 'quiet',
  label,
  sub,
  keyHint,
  labelClass = '',
  className = '',
  type = 'button',
  ...rest
}) => (
  <button type={type} className={`${base} ${toneClass[tone]} ${className}`} {...rest}>
    <span className="flex min-w-0 flex-col gap-1">
      <span className={`truncate ${labelClass}`}>{label}</span>
      {sub != null && <span className="truncate font-mono text-[11px] font-normal normal-case tracking-normal opacity-75">{sub}</span>}
    </span>
    {keyHint && <KeyHint k={keyHint} />}
  </button>
);

export interface HoldButtonProps extends Omit<ConsoleButtonProps, 'onClick'> {
  hold: HoldControl;
}

/**
 * Destructive action: press and hold for 600ms. A fill sweeps left to right (transform only);
 * releasing early cancels. Enter/Space held works too.
 */
export const HoldButton: React.FC<HoldButtonProps> = ({ hold, label, sub, keyHint, labelClass = '', tone = 'danger', className = '', disabled, ...rest }) => (
  <button
    type="button"
    disabled={disabled}
    className={`${base} ${toneClass[tone]} touch-none ${className}`}
    onPointerDown={e => {
      if (e.button !== 0) return;
      e.currentTarget.setPointerCapture?.(e.pointerId);
      hold.start();
    }}
    onPointerUp={hold.cancel}
    onPointerCancel={hold.cancel}
    onLostPointerCapture={hold.cancel}
    onKeyDown={e => {
      if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) {
        e.preventDefault();
        hold.start();
      }
    }}
    onKeyUp={e => {
      if (e.key === 'Enter' || e.key === ' ') hold.cancel();
    }}
    onContextMenu={e => e.preventDefault()}
    aria-label={typeof label === 'string' ? `${label} (press and hold)` : undefined}
    {...rest}
  >
    <span
      aria-hidden
      className="pointer-events-none absolute inset-0 -z-10 origin-left bg-current opacity-25"
      style={{
        transform: `scaleX(${hold.holding ? 1 : 0})`,
        transition: hold.holding ? `transform ${HOLD_MS}ms linear` : 'transform 140ms ease-out',
      }}
    />
    <span className="flex min-w-0 flex-col gap-1">
      <span className={`truncate ${labelClass}`}>{label}</span>
      <span className="truncate font-mono text-[11px] font-normal normal-case tracking-normal opacity-75">
        {hold.holding ? 'keep holding' : sub ?? 'hold'}
      </span>
    </span>
    {keyHint && <KeyHint k={keyHint} />}
  </button>
);
