/**
 * Small building blocks shared by the account screens (WP4): sign in, sign up, join, account,
 * dashboard and the create wizard. Form fields with labels, hints and inline errors wired for
 * screen readers; a password input with show / hide; error helpers for API and NotSupported
 * errors; the pending co-admin invite token.
 */
import React, { useId, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { NotSupported } from '@/lib/tournament/errors';

/* ------------------------------------------------------------------ errors */

/** `code` of an ApiError (`email_taken`, `slug_taken`, ...), if any. */
export function errorCode(e: unknown): string | undefined {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : undefined;
}

/** A readable message for any thrown value. */
export function errorMessage(e: unknown, fallback = 'Something went wrong. Try again.'): string {
  if (e instanceof Error && e.message) return e.message;
  if (typeof e === 'string' && e) return e;
  return fallback;
}

/** NotSupported (demo / Supabase backend) or a Worker endpoint that is not built yet (501). */
export function isNotAvailable(e: unknown): boolean {
  if (e instanceof NotSupported) return true;
  const err = e as { status?: unknown; code?: unknown } | null;
  return !!err && (err.status === 501 || err.code === 'not_implemented');
}

/* ------------------------------------------------------------ state.from */

/** `state.from` set by the guards (a Location) or by a link (a path string). */
type FromState = { from?: { pathname?: string; search?: string; hash?: string } | string } | null;

/** Where a guard wanted to go before sending the visitor to sign in, as a path. Ignores the auth pages. */
export function fromPath(state: unknown): string | null {
  const from = (state as FromState)?.from;
  if (!from) return null;
  const path = typeof from === 'string' ? from : `${from.pathname ?? ''}${from.search ?? ''}${from.hash ?? ''}`;
  if (!path.startsWith('/') || path.startsWith('//')) return null;
  if (/^\/(login|signup)(\/|\?|#|$)/.test(path)) return null;
  return path;
}

/* ----------------------------------------------------- pending join token */

/** Co-admin invite token kept while the visitor signs in or signs up (JoinPage). */
export const JOIN_TOKEN_KEY = 'tf_join_token';

export function readJoinToken(): string | null {
  try {
    return window.sessionStorage.getItem(JOIN_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function writeJoinToken(token: string): void {
  try {
    window.sessionStorage.setItem(JOIN_TOKEN_KEY, token);
  } catch {
    // storage unavailable: the visitor can open the link again
  }
}

export function clearJoinToken(): void {
  try {
    window.sessionStorage.removeItem(JOIN_TOKEN_KEY);
  } catch {
    // ignore
  }
}

/* ------------------------------------------------------------------ fields */

export interface FieldProps {
  label: React.ReactNode;
  /** Short help under the input (hidden while an error shows). */
  hint?: React.ReactNode;
  error?: React.ReactNode;
  /** Right side of the label row (e.g. a counter or a link). */
  aside?: React.ReactNode;
  className?: string;
  /** Renders the input; receives the ids and aria props to spread on it. */
  children: (a11y: {
    id: string;
    'aria-invalid': true | undefined;
    'aria-describedby': string | undefined;
  }) => React.ReactNode;
}

/** Label + input + hint / error, with `aria-describedby` and `aria-invalid` wired. */
export const Field: React.FC<FieldProps> = ({ label, hint, error, aside, className = '', children }) => {
  const id = useId();
  const noteId = `${id}-note`;
  const note = error || hint;
  return (
    <div className={`flex flex-col gap-1.5 min-w-0 ${className}`}>
      <div className="flex items-end justify-between gap-3">
        <label htmlFor={id} className="tf-label">
          {label}
        </label>
        {aside}
      </div>
      {children({ id, 'aria-invalid': error ? true : undefined, 'aria-describedby': note ? noteId : undefined })}
      {note && (
        <p id={noteId} className={`text-xs leading-snug ${error ? 'text-bad' : 'text-muted'}`}>
          {note}
        </p>
      )}
    </div>
  );
};

/** Password input with a show / hide toggle. Takes `ref` like an input (React 19). */
export const PasswordInput: React.FC<React.ComponentPropsWithRef<'input'>> = ({ className = '', ...props }) => {
  const [shown, setShown] = useState(false);
  return (
    <div className="relative">
      <input {...props} type={shown ? 'text' : 'password'} className={`tf-input pr-11 ${className}`} />
      <button
        type="button"
        onClick={() => setShown(s => !s)}
        className="absolute inset-y-0 right-0 w-11 flex items-center justify-center text-muted hover:text-ink"
        aria-label={shown ? 'Hide password' : 'Show password'}
        aria-pressed={shown}
      >
        {shown ? <EyeOff className="w-4 h-4" aria-hidden /> : <Eye className="w-4 h-4" aria-hidden />}
      </button>
    </div>
  );
};

/** Form-level error line (`role="alert"`). */
export const FormError: React.FC<{ children: React.ReactNode; testId?: string }> = ({ children, testId }) => (
  <p role="alert" data-testid={testId} className="text-sm text-bad border-l-4 border-bad pl-3 py-1 leading-snug">
    {children}
  </p>
);

/** Small spinner for buttons. */
export const Spinner: React.FC = () => (
  <span className="inline-block w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin" aria-hidden />
);

/* ------------------------------------------------------------------ layout */

/**
 * Two-column layout of the sign-in and sign-up pages: headline on the left (top on phones),
 * the form on the right. Compact on phones so the form starts above the fold.
 */
export const AuthLayout: React.FC<{
  eyebrow: React.ReactNode;
  title: React.ReactNode;
  lead?: React.ReactNode;
  children: React.ReactNode;
  testId?: string;
}> = ({ eyebrow, title, lead, children, testId }) => (
  <div
    className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-6 items-start py-0 sm:py-4 lg:py-14"
    data-testid={testId}
  >
    <div className="lg:col-span-6 lg:pr-10">
      <p className="tf-label mb-3 sm:mb-4">{eyebrow}</p>
      <h1 className="tf-display text-[44px] sm:text-[72px]">{title}</h1>
      {lead && <p className="mt-3 sm:mt-5 max-w-md text-sm sm:text-base text-muted leading-relaxed">{lead}</p>}
    </div>
    <div className="lg:col-span-6 flex flex-col gap-5 w-full max-w-[460px] lg:ml-auto">{children}</div>
  </div>
);

/** Centred single column for the platform pages (join, account, wizard). */
export const NarrowPage: React.FC<{ children: React.ReactNode; className?: string; testId?: string }> = ({
  children,
  className = '',
  testId,
}) => (
  <div className={`w-full max-w-[640px] mx-auto ${className}`} data-testid={testId}>
    {children}
  </div>
);

/** Date column (`YYYY-MM-DD`) as "12 Apr 2027", or null. */
export function formatDay(day: string | null | undefined): string | null {
  if (!day) return null;
  const d = new Date(`${day.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
}
