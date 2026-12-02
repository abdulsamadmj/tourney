import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Ban, Check, Copy, ExternalLink, Eye, KeyRound, LogOut, ShieldCheck, ShieldOff, Trash2, UserCheck, type LucideIcon } from 'lucide-react';
import { Tag } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Loader } from '@/components/ui/Loader';
import { Modal } from '@/components/ui/Modal';
import { useAuth } from '@/features/authentication/AuthContext';
import { ApiError } from '@/lib/cloudflare/api';
import { platformApi } from '@/lib/cloudflare/platform';
import { tPath } from '@/lib/tournament/paths';
import type { OwnsTournamentsDetails, PlatformUserDetail, PlatformUserRow } from '@/types/platform';
import { AuditLine } from './AuditParts';
import {
  deleteUserConfirm,
  formatDate,
  formatDateTime,
  formatRelative,
  methodsLabel,
  userActions,
  userRoleLabel,
  userRoleTone,
  type UserActionKey,
} from './format';
import { Avatar, ConfirmDialog, ErrorState, errorCode, errorMessage, useAction } from './ui';

const ACTION_META: Record<UserActionKey, { label: string; icon: LucideIcon; danger?: boolean }> = {
  sign_out: { label: 'Sign out everywhere', icon: LogOut },
  reset_password: { label: 'Reset password', icon: KeyRound },
  disable: { label: 'Disable account', icon: Ban, danger: true },
  enable: { label: 'Enable account', icon: UserCheck },
  grant_admin: { label: 'Make platform admin', icon: ShieldCheck },
  revoke_admin: { label: 'Remove platform admin', icon: ShieldOff },
  impersonate: { label: 'View as (read-only)', icon: Eye },
  delete: { label: 'Delete account', icon: Trash2, danger: true },
};

const ROLE_LABEL = { owner: 'Owner', admin: 'Co-admin' } as const;

/** Strips the row-only fields so a list can take the updated detail back. */
function toRow(d: PlatformUserDetail): PlatformUserRow {
  const { memberships: _m, captain: _c, sessions: _s, activity: _a, ...row } = d;
  return row;
}

/** Short browser name from a user agent ("Chrome on macOS"). */
function browser(ua: string | null): string {
  if (!ua) return 'Unknown browser';
  const b = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${b} on ${os}` : b;
}

export interface UserDetailProps {
  userId: string;
  /** Row from the list, shown while the detail loads. */
  initial?: PlatformUserRow | null;
  /** After an action: the updated row, or null when the user was deleted. */
  onChanged?: (row: PlatformUserRow | null) => void;
  variant: 'drawer' | 'page';
}

/**
 * One user: header, actions (each with its confirm and a toast), tournaments, sessions and activity.
 * Used by the drawer on /platform/users and by /platform/users/:id.
 */
export const UserDetail: React.FC<UserDetailProps> = ({ userId, initial, onChanged, variant }) => {
  const { user: me } = useAuth();
  const selfId = (me as { id?: string } | null)?.id ?? null;
  const [detail, setDetail] = useState<PlatformUserDetail | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [pending, setPending] = useState<UserActionKey | null>(null);
  const [reason, setReason] = useState('');
  const [tempPassword, setTempPassword] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  /** 409 owns_tournaments: what must be transferred or deleted first (shown in the delete dialog). */
  const [owned, setOwned] = useState<OwnsTournamentsDetails['tournaments'] | null>(null);
  const { busy, run } = useAction();

  const load = useCallback(async () => {
    setFailed(null);
    try {
      const d = await platformApi.user(userId);
      setDetail(d);
      return d;
    } catch (err) {
      setFailed(errorMessage(err));
      return null;
    }
  }, [userId]);

  useEffect(() => {
    setDetail(null);
    void load();
  }, [load]);

  const row: PlatformUserRow | null = detail ?? initial ?? null;
  if (!row) {
    if (failed) return <div className="p-5"><ErrorState message={`Could not load this user. ${failed}`} onRetry={() => void load()} /></div>;
    return <div className="py-20"><Loader label="Loading user" /></div>;
  }

  const actions = userActions(row, selfId).filter(a => a.visible);
  const del = deleteUserConfirm(row);

  const after = async () => {
    const d = await load();
    if (d) onChanged?.(toRow(d));
  };

  const perform = async (key: UserActionKey) => {
    const name = row.name;
    switch (key) {
      case 'sign_out': {
        const ok = await run(key, () => platformApi.signOutUser(row.id), { done: 'Signed out everywhere', detail: `${name} must sign in again.`, fail: 'Could not sign them out' });
        if (ok) await after();
        break;
      }
      case 'reset_password': {
        const r = await run(key, () => platformApi.resetPassword(row.id), {
          done: 'Password reset',
          detail: 'Copy the temporary password now. It is shown once.',
          fail: 'Could not reset the password',
        });
        if (r) {
          setCopied(false);
          setTempPassword(r.temp_password);
          await after();
        }
        break;
      }
      case 'disable': {
        const ok = await run(key, () => platformApi.disableUser(row.id, reason.trim() || undefined), {
          done: 'Account disabled',
          detail: `${name} is signed out and cannot sign in.`,
          fail: 'Could not disable the account',
        });
        if (ok) await after();
        break;
      }
      case 'enable': {
        const ok = await run(key, () => platformApi.enableUser(row.id), { done: 'Account enabled', detail: `${name} can sign in again.`, fail: 'Could not enable the account' });
        if (ok) await after();
        break;
      }
      case 'grant_admin':
      case 'revoke_admin': {
        const grant = key === 'grant_admin';
        const ok = await run(key, () => platformApi.setPlatformAdmin(row.id, grant), {
          done: grant ? 'Platform admin added' : 'Platform admin removed',
          detail: grant ? `${name} can now open this console.` : `${name} no longer sees this console.`,
          fail: grant ? 'Could not make them a platform admin' : 'Could not remove the admin role',
        });
        if (ok) await after();
        break;
      }
      case 'impersonate': {
        const ok = await run(key, () => platformApi.impersonate(row.id), { done: `Viewing as ${name}`, detail: 'Read-only for 30 minutes.', fail: 'Could not view as this user' });
        if (ok) {
          // The session cookie changed: reload the app as them (the console is hidden while viewing as).
          window.location.assign('/dashboard');
        }
        break;
      }
      case 'delete': {
        let blocked = false;
        const ok = await run(key, () => platformApi.deleteUser(row.id, del.value), {
          done: 'Account deleted',
          detail: `${name} and their sign-in methods are gone.`,
          fail: 'Could not delete the account',
          onError: err => {
            if (errorCode(err) === 'owns_tournaments') {
              const list = ((err as ApiError).details as OwnsTournamentsDetails | undefined)?.tournaments ?? [];
              setOwned(list);
              blocked = true;
              const names = list.map(t => t.name).join(', ');
              return `They own ${names || 'tournaments'}. Transfer or delete ${list.length === 1 ? 'it' : 'them'} first.`;
            }
            return undefined;
          },
        });
        if (blocked) return; // keep the dialog open with the list
        if (ok) onChanged?.(null);
        break;
      }
    }
    setPending(null);
    setReason('');
  };

  const start = (key: UserActionKey) => {
    if (key === 'enable') void perform(key);
    else setPending(key);
  };

  const copy = async () => {
    if (!tempPassword) return;
    try {
      await navigator.clipboard.writeText(tempPassword);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  const confirmCopy: Record<Exclude<UserActionKey, 'enable'>, { title: string; body: React.ReactNode; label: string; danger?: boolean }> = {
    sign_out: { title: 'Sign out everywhere?', body: `Ends every open session of ${row.name}. They can sign in again straight away.`, label: 'Sign out' },
    reset_password: {
      title: 'Reset the password?',
      body: `${row.name} is signed out everywhere and gets a temporary password, which you see once. They must choose a new one at their next sign-in.`,
      label: 'Reset password',
    },
    disable: { title: 'Disable this account?', body: `${row.name} is signed out everywhere and cannot sign in until you enable the account again.`, label: 'Disable', danger: true },
    grant_admin: {
      title: 'Make platform admin?',
      body: `${row.name} will be able to disable any account and delete any tournament from this console.`,
      label: 'Make platform admin',
    },
    revoke_admin: { title: 'Remove platform admin?', body: `${row.name} keeps their account but can no longer open this console.`, label: 'Remove admin' },
    impersonate: {
      title: `View as ${row.name}?`,
      body: 'You see the app exactly as they do, read-only, for 30 minutes. Every save is refused. A banner lets you stop at any time. This is recorded in the audit log.',
      label: 'View as',
    },
    delete: {
      title: 'Delete this account?',
      body: `This permanently deletes ${row.name}, their sign-in methods and sessions. It cannot be undone. Tournaments they own must be transferred or deleted first.`,
      label: 'Delete account',
      danger: true,
    },
  };
  const c = pending && pending !== 'enable' ? confirmCopy[pending] : null;
  const drawer = variant === 'drawer';

  return (
    <div className={drawer ? '' : 'space-y-5'} data-testid="platform-user" data-user-id={row.id}>
      {/* Header */}
      <header className={drawer ? 'px-5 pt-5 pb-4 pr-14 border-b border-line' : 'tf-panel p-5'}>
        <div className="flex items-start gap-3">
          <Avatar name={row.name} image={row.image} size={drawer ? 44 : 52} />
          <div className="min-w-0 flex-1">
            <h2 className="tf-display text-[24px] sm:text-[28px] !leading-tight break-words">{row.name}</h2>
            <p className="text-sm text-muted break-all">{row.email ?? 'No email (captain)'}</p>
            <div className="flex flex-wrap gap-x-3 gap-y-1.5 mt-2">
              <Tag tone={userRoleTone(row)}>{userRoleLabel(row)}</Tag>
              <Tag tone={row.status === 'disabled' ? 'bad' : 'good'} data-testid="user-status">
                {row.status === 'disabled' ? 'Disabled' : 'Active'}
              </Tag>
              {row.methods.length > 0 && <Tag plain>{methodsLabel(row.methods)}</Tag>}
            </div>
          </div>
        </div>
        {row.status === 'disabled' && row.disabled_reason && (
          <p className="mt-3 text-xs text-bad">Reason: {row.disabled_reason}</p>
        )}
        <dl className={`grid grid-cols-2 gap-x-4 gap-y-2 mt-4 text-xs ${drawer ? '' : 'sm:max-w-sm'}`}>
          <div>
            <dt className="tf-label !text-[9.5px]">Created</dt>
            <dd className="text-ink mt-0.5" title={formatDateTime(row.created_at)}>{formatDate(row.created_at)}</dd>
          </div>
          <div>
            <dt className="tf-label !text-[9.5px]">Last sign-in</dt>
            <dd className="text-ink mt-0.5" title={formatDateTime(row.last_sign_in_at)}>{formatRelative(row.last_sign_in_at, Date.now(), 'Never')}</dd>
          </div>
        </dl>
      </header>

      <div className={drawer ? 'divide-y divide-line' : 'grid grid-cols-1 lg:grid-cols-3 gap-5 items-start'}>
        {/* Actions */}
        <section className={drawer ? 'px-5 py-4' : 'tf-panel lg:col-span-1'} aria-label="Actions">
          {!drawer && (
            <header className="tf-panel-head">
              <span>Actions</span>
            </header>
          )}
          {drawer && <p className="tf-label mb-2">Actions</p>}
          <ul className={drawer ? 'flex flex-col' : 'flex flex-col p-2'}>
            {actions.map(a => {
              const m = ACTION_META[a.key];
              const Icon = m.icon;
              return (
                <li key={a.key}>
                  <button
                    type="button"
                    onClick={() => start(a.key)}
                    disabled={!!a.blocked || busy !== null}
                    title={a.blocked ?? undefined}
                    data-testid={`user-action-${a.key.replace(/_/g, '-')}`}
                    className={`w-full flex items-center gap-3 px-2.5 py-2.5 text-left text-sm rounded-card-sm transition-colors cursor-pointer disabled:cursor-not-allowed hover:bg-surface-2 disabled:hover:bg-transparent ${
                      m.danger ? 'text-bad' : 'text-ink'
                    } ${a.blocked ? 'opacity-45' : ''}`}
                  >
                    <Icon className="w-4 h-4 shrink-0" aria-hidden />
                    <span className="flex-1 min-w-0">
                      <span className="block font-semibold">{m.label}</span>
                      {a.blocked && <span className="block text-[11.5px] text-muted font-normal">{a.blocked}</span>}
                    </span>
                    {busy === a.key && <span className="w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin" aria-hidden />}
                  </button>
                </li>
              );
            })}
          </ul>
          {drawer && (
            <Link to={`/platform/users/${encodeURIComponent(row.id)}`} className="mt-2 inline-flex items-center gap-1.5 text-xs text-muted hover:text-ink" data-testid="user-open-page">
              Open full page <ExternalLink className="w-3 h-3" aria-hidden />
            </Link>
          )}
        </section>

        <div className={drawer ? 'divide-y divide-line' : 'lg:col-span-2 space-y-5'}>
          {/* Tournaments */}
          <Block title="Tournaments" drawer={drawer} count={detail ? detail.memberships.length + (detail.captain ? 1 : 0) : undefined}>
            {!detail ? (
              <Pending />
            ) : detail.memberships.length === 0 && !detail.captain ? (
              <p className="text-sm text-muted px-4 py-3">None.</p>
            ) : (
              <ul className="divide-y divide-line">
                {detail.memberships.map(m => (
                  <li key={m.tournament_id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                    <Link to={tPath(m.slug, '/admin')} className="min-w-0 flex-1 truncate text-ink hover:underline">
                      {m.name}
                      <span className="text-muted font-mono text-xs ml-2">/{m.slug}</span>
                    </Link>
                    <Tag tone={m.role === 'owner' ? 'accent' : 'muted'}>{ROLE_LABEL[m.role] ?? m.role}</Tag>
                  </li>
                ))}
                {detail.captain && (
                  <li className="flex items-center gap-3 px-4 py-2.5 text-sm">
                    <Link to={tPath(detail.captain.slug)} className="min-w-0 flex-1 truncate text-ink hover:underline">
                      {detail.captain.name}
                      {detail.captain.team_name && <span className="text-muted text-xs ml-2">{detail.captain.team_name}</span>}
                    </Link>
                    <Tag>Captain</Tag>
                  </li>
                )}
              </ul>
            )}
          </Block>

          {/* Sessions */}
          <Block title="Open sessions" drawer={drawer} count={detail?.sessions.length}>
            {!detail ? (
              <Pending />
            ) : detail.sessions.length === 0 ? (
              <p className="text-sm text-muted px-4 py-3">Not signed in anywhere.</p>
            ) : (
              <ul className="divide-y divide-line">
                {detail.sessions.map(s => (
                  <li key={s.id} className="px-4 py-2.5 text-sm flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-ink truncate">
                        {browser(s.user_agent)}
                        {s.impersonated_by && <span className="text-warn text-xs ml-2">viewed as by an admin</span>}
                      </p>
                      <p className="text-xs text-muted font-mono truncate">
                        {s.ip ?? 'no IP'} · {s.kind === 'legacy' ? 'legacy cookie' : 'session'}
                      </p>
                    </div>
                    <span className="text-[11px] font-mono text-muted shrink-0 text-right" title={`Started ${formatDateTime(s.created_at)}`}>
                      {formatRelative(s.last_seen_at ?? s.created_at)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Block>

          {/* Activity */}
          <Block
            title="Activity"
            drawer={drawer}
            count={detail?.activity.length}
            link={{ to: `/platform/audit?target=${encodeURIComponent(`user:${row.id}`)}`, label: 'Audit log' }}
          >
            {!detail ? (
              <Pending />
            ) : detail.activity.length === 0 ? (
              <p className="text-sm text-muted px-4 py-3">No audit entries about this user.</p>
            ) : (
              <ul className="divide-y divide-line">
                {detail.activity.map(e => (
                  <AuditLine key={e.id} entry={e} />
                ))}
              </ul>
            )}
          </Block>
        </div>
      </div>

      {c && pending && (
        <ConfirmDialog
          open
          onClose={() => {
            setPending(null);
            setReason('');
            setOwned(null);
          }}
          onConfirm={() => perform(pending)}
          busy={busy === pending}
          title={c.title}
          body={c.body}
          confirmLabel={c.label}
          tone={c.danger ? 'danger' : 'primary'}
          typed={pending === 'delete' ? { value: del.value, kind: del.kind, label: del.kind === 'email' ? 'Email address' : 'Name' } : undefined}
          testId={`confirm-${pending.replace(/_/g, '-')}`}
        >
          {pending === 'delete' && owned && (
            <div className="border-l-2 border-warn pl-3 space-y-1.5" role="alert" data-testid="delete-owns-tournaments">
              <p className="text-sm text-ink">
                {row.name} still owns {owned.length === 1 ? 'this tournament' : `these ${owned.length} tournaments`}. Transfer or delete{' '}
                {owned.length === 1 ? 'it' : 'them'} first:
              </p>
              <ul className="text-sm space-y-0.5">
                {owned.map(t => (
                  <li key={t.id}>
                    <Link to={`/platform/tournaments?q=${encodeURIComponent(t.slug)}`} className="text-ink underline decoration-line underline-offset-2 hover:decoration-accent">
                      {t.name}
                    </Link>
                    <span className="text-muted font-mono text-xs ml-2">/{t.slug}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {pending === 'disable' && (
            <label className="block space-y-1.5">
              <span className="text-xs text-muted">Reason (optional, kept with the account)</span>
              <input className="tf-input" value={reason} onChange={e => setReason(e.target.value)} maxLength={200} placeholder="Spam sign-ups" data-testid="disable-reason" />
            </label>
          )}
        </ConfirmDialog>
      )}

      {/* Temporary password: shown once, cleared on close. */}
      <Modal isOpen={tempPassword !== null} onClose={() => setTempPassword(null)} title="Temporary password" maxWidth="sm">
        <div className="space-y-4" data-testid="temp-password-dialog">
          <p className="text-sm text-muted">
            Give this to {row.name} privately. It will not be shown again, and it is not kept anywhere, not even in the audit log. They must choose a new password when they sign in with it.
          </p>
          <div className="flex items-stretch gap-2">
            <code className="flex-1 min-w-0 font-mono text-[17px] text-ink bg-bg border border-line rounded-card-sm px-3 py-2.5 break-all select-all" data-testid="temp-password">
              {tempPassword}
            </code>
            <Button variant="secondary" onClick={() => void copy()} aria-label="Copy password" data-testid="temp-password-copy">
              {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
              <span className="hidden sm:inline">{copied ? 'Copied' : 'Copy'}</span>
            </Button>
          </div>
          <div className="flex justify-end">
            <Button onClick={() => setTempPassword(null)} data-testid="temp-password-done">
              Done
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};

const Pending: React.FC = () => (
  <div className="px-4 py-3 space-y-2" aria-hidden>
    <div className="h-3 w-2/3 bg-surface-2 rounded animate-pulse" />
    <div className="h-3 w-1/2 bg-surface-2 rounded animate-pulse" />
  </div>
);

const Block: React.FC<{ title: string; drawer: boolean; count?: number; link?: { to: string; label: string }; children: React.ReactNode }> = ({
  title,
  drawer,
  count,
  link,
  children,
}) =>
  drawer ? (
    <section className="py-3" aria-label={title}>
      <p className="tf-label px-5 pb-1 flex items-center gap-3">
        <span className="flex-1">{title}</span>
        {link && (
          <Link to={link.to} className="hover:text-ink">
            {link.label} →
          </Link>
        )}
        {count != null && <span className="font-mono">{count}</span>}
      </p>
      <div className="[&_li]:!px-5">{children}</div>
    </section>
  ) : (
    <section className="tf-panel" aria-label={title}>
      <header className="tf-panel-head">
        <span>{title}</span>
        <span className="flex items-center gap-3">
          {link && (
            <Link to={link.to} className="text-[11px]">
              {link.label} →
            </Link>
          )}
          {count != null && <span className="font-mono text-[11px]">{count}</span>}
        </span>
      </header>
      {children}
    </section>
  );
