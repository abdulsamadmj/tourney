/**
 * Small building blocks shared by the /platform console pages: drawer, confirm dialog (with typed
 * confirmation), switch, avatar, empty and error states, and the action runner that reports every
 * result in a toast.
 */
import React, { useCallback, useEffect, useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { AlertTriangle, RefreshCw, Search, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { ApiError } from '@/lib/cloudflare/api';
import { errorText, initials, typedConfirmMatches, type Tone } from './format';

// ---------------------------------------------------------------- errors and actions

/** Readable message for a failed request. */
export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 501) return 'This part of the platform API is not available yet.';
    return errorText(err.code, err.message);
  }
  return err instanceof Error ? err.message : String(err);
}

/** The API error code of a failed request ('' for anything else). */
export function errorCode(err: unknown): string {
  return err instanceof ApiError ? err.code : '';
}

/**
 * Runs one console action at a time per key, reports the result in a toast and returns the value
 * (undefined on failure). `busy` holds the key that is running.
 */
export function useAction() {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const run = useCallback(
    async <T,>(
      key: string,
      fn: () => Promise<T>,
      msg: {
        done?: string | ((v: T) => string);
        detail?: string | ((v: T) => string | undefined);
        fail: string;
        /** Custom toast text; `false` handles the error without a toast (e.g. a confirm-and-retry step). */
        onError?: (err: unknown) => string | false | undefined;
      },
    ): Promise<T | undefined> => {
      setBusy(key);
      try {
        const v = await fn();
        if (msg.done) {
          const title = typeof msg.done === 'function' ? msg.done(v) : msg.done;
          const detail = typeof msg.detail === 'function' ? msg.detail(v) : msg.detail;
          toast.success(title, detail);
        }
        return v;
      } catch (err) {
        const custom = msg.onError?.(err);
        if (custom !== false) toast.error(msg.fail, custom ?? errorMessage(err));
        return undefined;
      } finally {
        setBusy(null);
      }
    },
    [toast],
  );
  return { busy, run };
}

// ---------------------------------------------------------------- confirm

export interface ConfirmDialogProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
  title: string;
  /** What happens, in one or two short lines. */
  body: React.ReactNode;
  confirmLabel: string;
  tone?: 'danger' | 'primary';
  busy?: boolean;
  /** Typed confirmation: the action stays disabled until this value is typed. */
  typed?: { value: string; kind: 'email' | 'name'; label: string };
  /** Extra controls (a reason field, a force checkbox). */
  children?: React.ReactNode;
  testId?: string;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  open,
  onClose,
  onConfirm,
  title,
  body,
  confirmLabel,
  tone = 'primary',
  busy,
  typed,
  children,
  testId,
}) => {
  const [text, setText] = useState('');
  const inputId = useId();
  useEffect(() => {
    if (open) setText('');
  }, [open]);
  const ok = !typed || typedConfirmMatches(typed.value, text, typed.kind);
  return (
    <Modal isOpen={open} onClose={onClose} title={title} maxWidth="md">
      <form
        className="space-y-4"
        data-testid={testId}
        onSubmit={e => {
          e.preventDefault();
          if (ok && !busy) void onConfirm();
        }}
      >
        <div className="text-sm text-muted leading-relaxed">{body}</div>
        {children}
        {typed && (
          <div className="space-y-1.5">
            <label htmlFor={inputId} className="text-xs text-muted block">
              Type <span className="font-mono text-ink break-all select-all">{typed.value}</span> to confirm
            </label>
            <input
              id={inputId}
              className="tf-input font-mono"
              value={text}
              onChange={e => setText(e.target.value)}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              aria-label={typed.label}
              data-testid="confirm-typed"
              autoFocus
            />
          </div>
        )}
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-1">
          <Button type="button" variant="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant={tone === 'danger' ? 'danger' : 'primary'} disabled={!ok} isLoading={busy} data-testid="confirm-submit">
            {confirmLabel}
          </Button>
        </div>
      </form>
    </Modal>
  );
};

// ---------------------------------------------------------------- drawer

export const Drawer: React.FC<{
  open: boolean;
  onClose: () => void;
  label: string;
  children: React.ReactNode;
  testId?: string;
}> = ({ open, onClose, label, children, testId }) => {
  const reduce = useReducedMotion();
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      // A dialog opened from the drawer handles its own Escape first.
      if (e.key === 'Escape' && !document.querySelector('[role="dialog"][aria-modal="true"]:not([data-drawer])')) onClose();
    };
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);
  if (typeof document === 'undefined') return null;
  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[65]">
          <motion.div
            className="absolute inset-0 bg-bg/70"
            onClick={onClose}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
          />
          <motion.aside
            role="dialog"
            aria-modal="true"
            aria-label={label}
            data-drawer=""
            data-testid={testId}
            className="absolute inset-y-0 right-0 w-full sm:w-[440px] bg-surface border-l border-line flex flex-col"
            style={{ boxShadow: 'var(--shadow)' }}
            initial={{ x: reduce ? 0 : 40, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: reduce ? 0 : 40, opacity: 0, transition: { duration: 0.12 } }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
          >
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="tf-btn tf-btn-quiet tf-btn-sm !px-2 absolute right-3 top-3 z-10"
            >
              <X />
            </button>
            <div className="flex-1 min-h-0 overflow-y-auto">{children}</div>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
};

// ---------------------------------------------------------------- bits

export const Avatar: React.FC<{ name: string; image?: string | null; size?: number }> = ({ name, image, size = 32 }) => {
  const [broken, setBroken] = useState(false);
  const style = { width: size, height: size, fontSize: Math.round(size * 0.38) } as React.CSSProperties;
  if (image && !broken) {
    return (
      <img
        src={image}
        alt=""
        referrerPolicy="no-referrer"
        onError={() => setBroken(true)}
        className="shrink-0 rounded-full object-cover bg-surface-2 border border-line"
        style={style}
      />
    );
  }
  return (
    <span
      aria-hidden
      className="shrink-0 rounded-full bg-surface-2 border border-line text-muted font-mono font-semibold inline-flex items-center justify-center"
      style={style}
    >
      {initials(name)}
    </span>
  );
};

const DOT: Record<Tone, string> = {
  good: 'bg-good',
  bad: 'bg-bad',
  warn: 'bg-warn',
  accent: 'bg-accent',
  ink: 'bg-ink',
  muted: 'bg-muted',
};

export const Dot: React.FC<{ tone: Tone; title?: string }> = ({ tone, title }) => (
  <span className={`inline-block w-2 h-2 rounded-full shrink-0 ${DOT[tone]}`} title={title} aria-hidden={!title} role={title ? 'img' : undefined} aria-label={title} />
);

/** Accessible on/off switch drawn with theme tokens. */
export const Switch: React.FC<{
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  disabled?: boolean;
  testId?: string;
}> = ({ checked, onChange, label, disabled, testId }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    disabled={disabled}
    data-testid={testId}
    onClick={() => onChange(!checked)}
    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 ${
      checked ? 'bg-accent border-accent' : 'bg-surface-2 border-line'
    }`}
  >
    <span
      aria-hidden
      className={`inline-block h-4 w-4 rounded-full transition-transform ${checked ? 'translate-x-[22px] bg-accent-ink' : 'translate-x-[3px] bg-muted'}`}
    />
  </button>
);

export const EmptyState: React.FC<{ title: string; hint?: string }> = ({ title, hint }) => (
  <div className="px-5 py-12 text-center">
    <p className="text-sm font-semibold text-ink">{title}</p>
    {hint && <p className="text-xs text-muted mt-1">{hint}</p>}
  </div>
);

export const ErrorState: React.FC<{ message: string; onRetry: () => void }> = ({ message, onRetry }) => (
  <div className="tf-panel px-5 py-10 flex flex-col items-center text-center gap-3" role="alert">
    <AlertTriangle className="w-5 h-5 text-bad" aria-hidden />
    <p className="text-sm text-ink max-w-md">{message}</p>
    <Button variant="secondary" size="sm" onClick={onRetry}>
      <RefreshCw className="w-3.5 h-3.5" /> Try again
    </Button>
  </div>
);

/** Thin loading row for lists that are refreshing in place. */
export const LoadingRows: React.FC<{ rows?: number }> = ({ rows = 6 }) => (
  <div className="divide-y divide-line" aria-hidden>
    {Array.from({ length: rows }, (_, i) => (
      <div key={i} className="px-4 py-4 flex items-center gap-3">
        <span className="w-8 h-8 rounded-full bg-surface-2 animate-pulse" />
        <span className="h-3 rounded bg-surface-2 animate-pulse" style={{ width: `${30 + ((i * 17) % 40)}%` }} />
      </div>
    ))}
  </div>
);

export const LoadMore: React.FC<{ shown: number; more: boolean; busy: boolean; onMore: () => void; noun: string }> = ({ shown, more, busy, onMore, noun }) => (
  <div className="flex items-center justify-between gap-3 px-4 py-3 border-t border-line">
    <span className="text-xs text-muted font-mono tabular-nums">
      {shown} {noun}
      {more ? '' : shown === 1 ? '' : ', all shown'}
    </span>
    {more && (
      <Button variant="secondary" size="sm" onClick={onMore} isLoading={busy} data-testid="load-more">
        Load more
      </Button>
    )}
  </div>
);

/** Section heading inside a page (not the top bar title). */
export const PageIntro: React.FC<{ children: React.ReactNode; actions?: React.ReactNode }> = ({ children, actions }) => (
  <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
    <p className="text-sm text-muted max-w-2xl">{children}</p>
    {actions && <div className="flex flex-wrap gap-2 shrink-0">{actions}</div>}
  </div>
);

// ---------------------------------------------------------------- filters

/** Value that settles `ms` after the last change (search boxes). */
export function useDebounced<T>(value: T, ms = 250): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export const SearchBox: React.FC<{ value: string; onChange: (v: string) => void; placeholder: string; label: string; testId?: string }> = ({
  value,
  onChange,
  placeholder,
  label,
  testId,
}) => (
  <div className="relative flex-1 min-w-0 sm:max-w-sm">
    <Search className="w-4 h-4 text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden />
    <input
      type="search"
      className="tf-input !pl-9"
      value={value}
      onChange={e => onChange(e.target.value)}
      placeholder={placeholder}
      aria-label={label}
      maxLength={80}
      data-testid={testId}
    />
  </div>
);

/** Segmented filter (`tf-seg`). */
export function SegFilter<V extends string>({
  value,
  options,
  onChange,
  label,
  testId,
}: {
  value: V;
  options: readonly { value: V; label: string }[];
  onChange: (v: V) => void;
  label: string;
  testId?: string;
}) {
  return (
    <div className="tf-seg" role="group" aria-label={label} data-testid={testId}>
      {options.map(o => (
        <button key={o.value} type="button" className="tf-seg-btn" aria-pressed={value === o.value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}
