import React, { useCallback, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { Tag } from '@/components/ui/Badge';
import { platformApi } from '@/lib/cloudflare/platform';
import type { PlatformUserRow, UserKind, UserStatus } from '@/types/platform';
import { formatDate, formatDateTime, formatRelative, methodsLabel, normaliseSearch, userRoleLabel, userRoleTone, userTournamentsLabel } from './format';
import { UserDetail } from './UserDetail';
import { usePagedList } from './usePagedList';
import { Avatar, Drawer, EmptyState, ErrorState, LoadMore, LoadingRows, SearchBox, SegFilter, useDebounced } from './ui';

const KINDS = [
  { value: '', label: 'All' },
  { value: 'organiser', label: 'Organisers' },
  { value: 'captain', label: 'Link accounts' },
] as const;
const STATUSES = [
  { value: '', label: 'Any status' },
  { value: 'active', label: 'Active' },
  { value: 'disabled', label: 'Disabled' },
] as const;

const StatusTag: React.FC<{ status: UserStatus }> = ({ status }) => (
  <Tag tone={status === 'disabled' ? 'bad' : 'good'}>{status === 'disabled' ? 'Disabled' : 'Active'}</Tag>
);

/**
 * /platform/users: every account (organisers and captains), newest first. Search by name or email,
 * filter by kind and status, 50 per page. A row opens the user drawer with the actions.
 */
export const PlatformUsersPage: React.FC = () => {
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState(params.get('q') ?? '');
  const [kind, setKind] = useState<UserKind | ''>((params.get('kind') as UserKind) || '');
  const [status, setStatus] = useState<UserStatus | ''>((params.get('status') as UserStatus) || '');
  const [open, setOpen] = useState<PlatformUserRow | null>(null);
  const search = normaliseSearch(useDebounced(q));

  const key = `${search ?? ''}|${kind}|${status}`;
  const fetchPage = useCallback(
    (cursor?: string) => platformApi.users({ q: search, kind: kind || undefined, status: status || undefined, cursor }),
    [search, kind, status],
  );
  const list = usePagedList<PlatformUserRow>(key, fetchPage);
  const now = useMemo(() => Date.now(), [list.rows]); // eslint-disable-line react-hooks/exhaustive-deps

  const syncUrl = (next: Record<string, string>) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) (v ? p.set(k, v) : p.delete(k));
    setParams(p, { replace: true });
  };

  const onChanged = (row: PlatformUserRow | null) => {
    if (!open) return;
    list.update(open.id, row);
    if (row) setOpen(row);
    else setOpen(null);
  };

  return (
    <div className="space-y-4" data-testid="platform-users">
      <div className="flex flex-col lg:flex-row lg:items-end gap-3">
        <SearchBox
          value={q}
          onChange={v => {
            setQ(v);
            syncUrl({ q: v.trim() });
          }}
          placeholder="Search name or email"
          label="Search users"
          testId="platform-users-search"
        />
        <div className="flex flex-wrap gap-x-5 gap-y-2 lg:ml-auto">
          <SegFilter value={kind} options={KINDS} onChange={v => { setKind(v); syncUrl({ kind: v }); }} label="Kind" testId="platform-users-kind" />
          <SegFilter value={status} options={STATUSES} onChange={v => { setStatus(v); syncUrl({ status: v }); }} label="Status" testId="platform-users-status" />
        </div>
      </div>

      {list.error && !list.rows.length ? (
        <ErrorState message={`Could not load users. ${list.error}`} onRetry={() => void list.reload()} />
      ) : (
        <section className="tf-panel overflow-hidden" aria-label="Users" aria-busy={list.loading}>
          {list.loading && !list.rows.length ? (
            <LoadingRows />
          ) : list.rows.length === 0 ? (
            <EmptyState title="No users match" hint={search ? `Nothing for "${search}".` : 'Try another filter.'} />
          ) : (
            <>
              {/* Desktop table */}
              <table className={`tf-table hidden md:table ${list.loading ? 'opacity-60' : ''}`}>
                <thead>
                  <tr>
                    <th>User</th>
                    <th>Role</th>
                    <th>Sign-in</th>
                    <th>Tournaments</th>
                    <th>Created</th>
                    <th>Last sign-in</th>
                    <th>Status</th>
                    <th aria-label="Open" />
                  </tr>
                </thead>
                <tbody>
                  {list.rows.map(u => (
                    <tr
                      key={u.id}
                      onClick={() => setOpen(u)}
                      className={`cursor-pointer ${open?.id === u.id ? '[&>td]:!bg-surface-2' : ''}`}
                      data-testid="platform-user-row"
                    >
                      <td className="max-w-[320px]">
                        <button type="button" onClick={() => setOpen(u)} className="flex items-center gap-3 min-w-0 text-left cursor-pointer w-full">
                          <Avatar name={u.name} image={u.image} />
                          <span className="min-w-0">
                            <span className="block font-semibold text-ink truncate">{u.name}</span>
                            <span className="block text-xs text-muted truncate">{u.email ?? 'No email'}</span>
                          </span>
                        </button>
                      </td>
                      <td>
                        <Tag tone={userRoleTone(u)}>{userRoleLabel(u)}</Tag>
                      </td>
                      <td className={`whitespace-nowrap ${u.methods.length ? 'text-muted' : 'text-bad'}`} data-testid="user-row-methods">
                        {methodsLabel(u.methods)}
                      </td>
                      <td className="text-muted whitespace-nowrap">{userTournamentsLabel(u)}</td>
                      <td className="text-muted whitespace-nowrap" title={formatDateTime(u.created_at)}>
                        {formatDate(u.created_at)}
                      </td>
                      <td className="text-muted whitespace-nowrap" title={formatDateTime(u.last_sign_in_at)}>
                        {formatRelative(u.last_sign_in_at, now, 'Never')}
                      </td>
                      <td>
                        <StatusTag status={u.status} />
                      </td>
                      <td className="w-8 text-muted">
                        <ChevronRight className="w-4 h-4" aria-hidden />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              {/* Phone cards */}
              <ul className={`md:hidden divide-y divide-line ${list.loading ? 'opacity-60' : ''}`}>
                {list.rows.map(u => (
                  <li key={u.id}>
                    <button type="button" onClick={() => setOpen(u)} className="w-full text-left px-4 py-3.5 flex items-start gap-3 cursor-pointer active:bg-surface-2" data-testid="platform-user-row">
                      <Avatar name={u.name} image={u.image} size={36} />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2">
                          <span className="font-semibold text-ink truncate flex-1 min-w-0">{u.name}</span>
                          <StatusTag status={u.status} />
                        </span>
                        <span className="block text-xs text-muted truncate">{u.email ?? 'No email'}</span>
                        <span className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1.5 text-[11.5px] text-muted">
                          <Tag tone={userRoleTone(u)}>{userRoleLabel(u)}</Tag>
                          <span className={u.methods.length ? undefined : 'text-bad'}>{methodsLabel(u.methods)}</span>
                          <span>{userTournamentsLabel(u)}</span>
                          <span>Seen {formatRelative(u.last_sign_in_at, now, 'never')}</span>
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              <LoadMore shown={list.rows.length} more={list.hasMore} busy={list.loadingMore} onMore={() => void list.loadMore()} noun={list.rows.length === 1 ? 'user' : 'users'} />
            </>
          )}
        </section>
      )}

      <Drawer open={!!open} onClose={() => setOpen(null)} label={open ? `User ${open.name}` : 'User'} testId="platform-user-drawer">
        {open && <UserDetail key={open.id} userId={open.id} initial={open} onChanged={onChanged} variant="drawer" />}
      </Drawer>
    </div>
  );
};

export default PlatformUsersPage;
