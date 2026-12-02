import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRightLeft, Ban, ChevronRight, ExternalLink, Eye, EyeOff, ScrollText, Settings2, Trash2, UserCheck, type LucideIcon } from 'lucide-react';
import { Tag, LiveIndicator } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { platformApi } from '@/lib/cloudflare/platform';
import { tPath } from '@/lib/tournament/paths';
import type { PlatformTournamentQuery, PlatformTournamentRow, PlatformUserRow } from '@/types/platform';
import {
  auctionLabel,
  formatBytes,
  formatCount,
  formatDate,
  formatDateTime,
  normaliseSearch,
  storageView,
  tournamentState,
} from './format';
import { usePagedList } from './usePagedList';
import { Avatar, ConfirmDialog, Dot, Drawer, EmptyState, ErrorState, LoadMore, LoadingRows, SearchBox, errorCode, errorMessage, useAction, useDebounced } from './ui';

type StatusFilter = NonNullable<PlatformTournamentQuery['status']> | '';
const STATUSES: { value: StatusFilter; label: string }[] = [
  { value: '', label: 'All statuses' },
  { value: 'draft', label: 'Draft' },
  { value: 'registration', label: 'Registration' },
  { value: 'auction', label: 'Auction' },
  { value: 'ready', label: 'Ready' },
  { value: 'in_progress', label: 'In progress' },
  { value: 'completed', label: 'Completed' },
  { value: 'disabled', label: 'Disabled' },
];

const Storage: React.FC<{ t: PlatformTournamentRow; wide?: boolean }> = ({ t, wide }) => {
  const s = storageView(t.storage);
  return (
    <span className="inline-flex items-center gap-2 min-w-0" data-testid="tournament-storage">
      <Dot tone={s.tone} title={`Storage ${s.health}`} />
      <span className="min-w-0">
        <span className="block text-ink truncate">
          {s.backend}
          {s.status && s.status !== 'Active' && <span className="text-muted"> · {s.status}</span>}
        </span>
        {wide !== false && <span className="block text-[11.5px] text-muted font-mono truncate">{s.size || formatBytes(t.media_bytes)}</span>}
      </span>
    </span>
  );
};

const Auction: React.FC<{ status: PlatformTournamentRow['auction_status'] }> = ({ status }) => {
  const a = auctionLabel(status);
  return a.live ? <LiveIndicator label="Live" /> : <Tag tone={a.tone}>{a.label}</Tag>;
};

/**
 * /platform/tournaments: every tournament with owner, counts, auction, storage and created date.
 * A row opens a drawer with the actions: open, hide / show, disable / enable, transfer owner, delete.
 */
export const PlatformTournamentsPage: React.FC = () => {
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState(params.get('q') ?? '');
  const [status, setStatus] = useState<StatusFilter>((params.get('status') as StatusFilter) || '');
  const [open, setOpen] = useState<PlatformTournamentRow | null>(null);
  const search = normaliseSearch(useDebounced(q));

  const fetchPage = useCallback((cursor?: string) => platformApi.tournaments({ q: search, status: status || undefined, cursor }), [search, status]);
  const list = usePagedList<PlatformTournamentRow>(`${search ?? ''}|${status}`, fetchPage);

  const syncUrl = (next: Record<string, string>) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) (v ? p.set(k, v) : p.delete(k));
    setParams(p, { replace: true });
  };

  const onChanged = (row: PlatformTournamentRow | null) => {
    if (!open) return;
    list.update(open.id, row);
    setOpen(row);
  };

  return (
    <div className="space-y-4" data-testid="platform-tournaments">
      <div className="flex flex-col sm:flex-row sm:items-center gap-3">
        <SearchBox
          value={q}
          onChange={v => {
            setQ(v);
            syncUrl({ q: v.trim() });
          }}
          placeholder="Search name, slug or owner"
          label="Search tournaments"
          testId="platform-tournaments-search"
        />
        <select
          className="tf-input sm:!w-48 sm:ml-auto"
          value={status}
          onChange={e => {
            const v = e.target.value as StatusFilter;
            setStatus(v);
            syncUrl({ status: v });
          }}
          aria-label="Status"
          data-testid="platform-tournaments-status"
        >
          {STATUSES.map(s => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </select>
      </div>

      {list.error && !list.rows.length ? (
        <ErrorState message={`Could not load tournaments. ${list.error}`} onRetry={() => void list.reload()} />
      ) : (
        <section className="tf-panel overflow-hidden" aria-label="Tournaments" aria-busy={list.loading}>
          {list.loading && !list.rows.length ? (
            <LoadingRows />
          ) : list.rows.length === 0 ? (
            <EmptyState title="No tournaments match" hint={search ? `Nothing for "${search}".` : 'Try another filter.'} />
          ) : (
            <>
              <table className={`tf-table hidden lg:table ${list.loading ? 'opacity-60' : ''}`}>
                <thead>
                  <tr>
                    <th>Tournament</th>
                    <th>Owner</th>
                    <th className="tf-num">Teams</th>
                    <th className="tf-num">Players</th>
                    <th>Auction</th>
                    <th>Storage</th>
                    <th>Created</th>
                    <th>State</th>
                    <th aria-label="Open" />
                  </tr>
                </thead>
                <tbody>
                  {list.rows.map(t => {
                    const st = tournamentState(t);
                    return (
                      <tr key={t.id} onClick={() => setOpen(t)} className={`cursor-pointer ${open?.id === t.id ? '[&>td]:!bg-surface-2' : ''}`} data-testid="platform-tournament-row">
                        <td className="max-w-[260px]">
                          <button type="button" onClick={() => setOpen(t)} className="block min-w-0 w-full text-left cursor-pointer">
                            <span className="block font-semibold text-ink truncate">{t.name}</span>
                            <span className="block text-xs text-muted font-mono truncate">/{t.slug}</span>
                          </button>
                        </td>
                        <td className="max-w-[200px]">
                          {t.owner ? (
                            <span className="block min-w-0">
                              <span className="block text-ink truncate">{t.owner.name}</span>
                              <span className="block text-xs text-muted truncate">{t.owner.email ?? ''}</span>
                            </span>
                          ) : (
                            <span className="text-muted">No owner</span>
                          )}
                        </td>
                        <td className="tf-num">{formatCount(t.teams)}</td>
                        <td className="tf-num">{formatCount(t.players)}</td>
                        <td>
                          <Auction status={t.auction_status} />
                        </td>
                        <td className="max-w-[170px]">
                          <Storage t={t} />
                        </td>
                        <td className="text-muted whitespace-nowrap" title={formatDateTime(t.created_at)}>
                          {formatDate(t.created_at)}
                        </td>
                        <td>
                          <Tag tone={st.tone}>{st.label}</Tag>
                        </td>
                        <td className="w-8 text-muted">
                          <ChevronRight className="w-4 h-4" aria-hidden />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>

              <ul className={`lg:hidden divide-y divide-line ${list.loading ? 'opacity-60' : ''}`}>
                {list.rows.map(t => {
                  const st = tournamentState(t);
                  return (
                    <li key={t.id}>
                      <button type="button" onClick={() => setOpen(t)} className="w-full text-left px-4 py-3.5 cursor-pointer active:bg-surface-2 space-y-1.5" data-testid="platform-tournament-row">
                        <span className="flex items-start gap-2">
                          <span className="min-w-0 flex-1">
                            <span className="block font-semibold text-ink truncate">{t.name}</span>
                            <span className="block text-xs text-muted truncate">
                              <span className="font-mono">/{t.slug}</span> · {t.owner?.name ?? 'No owner'}
                            </span>
                          </span>
                          <Tag tone={st.tone}>{st.label}</Tag>
                        </span>
                        <span className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] text-muted">
                          <span className="font-mono tabular-nums">
                            {formatCount(t.teams)} teams · {formatCount(t.players)} players
                          </span>
                          <Auction status={t.auction_status} />
                          <span className="inline-flex items-center gap-1.5">
                            <Dot tone={storageView(t.storage).tone} />
                            {storageView(t.storage).backend} · {storageView(t.storage).size || formatBytes(t.media_bytes)}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              <LoadMore shown={list.rows.length} more={list.hasMore} busy={list.loadingMore} onMore={() => void list.loadMore()} noun={list.rows.length === 1 ? 'tournament' : 'tournaments'} />
            </>
          )}
        </section>
      )}

      <Drawer open={!!open} onClose={() => setOpen(null)} label={open ? `Tournament ${open.name}` : 'Tournament'} testId="platform-tournament-drawer">
        {open && <TournamentDetail key={open.id} t={open} onChanged={onChanged} />}
      </Drawer>
    </div>
  );
};

type TAction = 'visibility' | 'disable' | 'enable' | 'transfer' | 'delete';

const TournamentDetail: React.FC<{ t: PlatformTournamentRow; onChanged: (row: PlatformTournamentRow | null) => void }> = ({ t, onChanged }) => {
  const { busy, run } = useAction();
  const [pending, setPending] = useState<TAction | null>(null);
  const [reason, setReason] = useState('');
  /** The server said the auction is live (409 auction_live): the next confirm sends force. */
  const [liveConflict, setLiveConflict] = useState(false);
  const live = t.auction_status === 'active' || liveConflict;
  const st = tournamentState(t);
  const storage = storageView(t.storage);

  const close = () => {
    setPending(null);
    setReason('');
    setLiveConflict(false);
  };

  const toggleVisibility = async () => {
    const next = !t.is_public;
    const ok = await run('visibility', () => platformApi.setVisibility(t.id, next), {
      done: next ? 'Tournament shown' : 'Tournament hidden',
      detail: next ? `${t.name} is public again.` : `${t.name} is hidden from the public. Members still see it.`,
      fail: 'Could not change visibility',
    });
    if (ok) onChanged({ ...t, is_public: next });
  };

  const disable = async () => {
    // A live auction (known from the row, or reported by the server) is confirmed in this dialog first.
    const force = live;
    let conflict = false;
    const ok = await run('disable', () => platformApi.disableTournament(t.id, { reason: reason.trim() || undefined, force: force || undefined }), {
      done: 'Tournament disabled',
      detail: `${t.name} is not found for the public; its organisers see a disabled notice.`,
      fail: 'Could not disable the tournament',
      onError: err => {
        if (!force && errorCode(err) === 'auction_live') {
          conflict = true;
          return false;
        }
        return undefined;
      },
    });
    if (conflict) {
      setLiveConflict(true); // keep the dialog open on the "Disable anyway" step
      return;
    }
    if (ok) onChanged({ ...t, disabled: true, disabled_at: new Date().toISOString(), disabled_reason: reason.trim() || null, auction_status: t.auction_status });
    close();
  };

  const enable = async () => {
    const ok = await run('enable', () => platformApi.enableTournament(t.id), { done: 'Tournament enabled', detail: `${t.name} is back to normal.`, fail: 'Could not enable the tournament' });
    if (ok) onChanged({ ...t, disabled: false, disabled_at: null, disabled_reason: null });
  };

  const del = async () => {
    const ok = await run('delete', () => platformApi.deleteTournament(t.id, t.name), {
      done: 'Tournament deleted',
      detail: `${t.name}, its teams, players and media are gone.`,
      fail: 'Could not delete the tournament',
      onError: err => (errorCode(err) === 'auction_live' ? 'Its auction is live. Disable the tournament first, or wait until the auction ends.' : undefined),
    });
    close();
    if (ok) onChanged(null);
  };

  const actions: { key: TAction | 'open' | 'admin' | 'history'; label: string; icon: LucideIcon; danger?: boolean; href?: string; external?: boolean; onClick?: () => void }[] = [
    { key: 'open', label: 'Open public page', icon: ExternalLink, href: tPath(t.slug), external: true },
    { key: 'admin', label: 'Open admin', icon: Settings2, href: tPath(t.slug, '/admin') },
    { key: 'history', label: 'Audit history', icon: ScrollText, href: `/platform/audit?target=${encodeURIComponent(`tournament:${t.id}`)}` },
    { key: 'visibility', label: t.is_public ? 'Hide from the public' : 'Show to the public', icon: t.is_public ? EyeOff : Eye, onClick: () => void toggleVisibility() },
    t.disabled
      ? { key: 'enable', label: 'Enable tournament', icon: UserCheck, onClick: () => void enable() }
      : { key: 'disable', label: 'Disable tournament', icon: Ban, danger: true, onClick: () => setPending('disable') },
    { key: 'transfer', label: 'Transfer owner', icon: ArrowRightLeft, onClick: () => setPending('transfer') },
    { key: 'delete', label: 'Delete tournament', icon: Trash2, danger: true, onClick: () => setPending('delete') },
  ];

  return (
    <div data-testid="platform-tournament" data-tournament-id={t.id}>
      <header className="px-5 pt-5 pb-4 pr-14 border-b border-line">
        <h2 className="tf-display text-[24px] sm:text-[28px] !leading-tight break-words">{t.name}</h2>
        <p className="text-sm text-muted font-mono break-all">/{t.slug}</p>
        <div className="flex flex-wrap gap-x-3 gap-y-1.5 mt-2">
          <Tag tone={st.tone}>{st.label}</Tag>
          <Auction status={t.auction_status} />
        </div>
        {t.disabled && (
          <p className="mt-3 text-xs text-bad">
            Disabled {formatDate(t.disabled_at)}
            {t.disabled_reason ? `: ${t.disabled_reason}` : ''}
          </p>
        )}
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 mt-4 text-xs">
          <div className="col-span-2">
            <dt className="tf-label !text-[9.5px]">Owner</dt>
            <dd className="mt-1">
              {t.owner ? (
                <Link to={`/platform/users/${encodeURIComponent(t.owner.id)}`} className="inline-flex items-center gap-2 text-ink hover:underline">
                  <Avatar name={t.owner.name} size={22} />
                  <span className="truncate">
                    {t.owner.name}
                    {t.owner.email && <span className="text-muted"> · {t.owner.email}</span>}
                  </span>
                </Link>
              ) : (
                <span className="text-muted">No owner</span>
              )}
            </dd>
          </div>
          <div>
            <dt className="tf-label !text-[9.5px]">Teams · players</dt>
            <dd className="text-ink mt-0.5 font-mono">
              {formatCount(t.teams)} · {formatCount(t.players)}
            </dd>
          </div>
          <div>
            <dt className="tf-label !text-[9.5px]">Created</dt>
            <dd className="text-ink mt-0.5">{formatDate(t.created_at)}</dd>
          </div>
          <div className="col-span-2">
            <dt className="tf-label !text-[9.5px]">Storage</dt>
            <dd className="text-ink mt-1" data-testid="tournament-storage-detail">
              <span className="flex items-center gap-2">
                <Dot tone={storage.tone} title={`Health: ${storage.health}`} />
                <span>
                  {storage.backend} <span className="text-muted">· {storage.health}</span>
                </span>
                <span className="text-muted font-mono ml-auto">{storage.size || `${formatBytes(t.media_bytes)} · ${formatCount(t.media_count)} files`}</span>
              </span>
              {storage.status && (
                <span className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11.5px] text-muted" data-testid="tournament-storage-byo">
                  <span>Status: {storage.status}</span>
                  <span>{storage.lastTest}</span>
                  {storage.error && <span className="font-mono">Last error: {storage.error}</span>}
                  {storage.platformSize && <span className="font-mono">{storage.platformSize}</span>}
                </span>
              )}
            </dd>
          </div>
        </dl>
      </header>

      <section className="px-5 py-4" aria-label="Actions">
        <p className="tf-label mb-2">Actions</p>
        <ul className="flex flex-col">
          {actions.map(a => {
            const Icon = a.icon;
            const cls = `w-full flex items-center gap-3 px-2.5 py-2.5 text-left text-sm font-semibold rounded-card-sm transition-colors cursor-pointer hover:bg-surface-2 disabled:opacity-45 disabled:cursor-not-allowed ${
              a.danger ? 'text-bad' : 'text-ink'
            }`;
            const testId = `tournament-action-${a.key}`;
            return (
              <li key={a.key}>
                {a.href ? (
                  a.external ? (
                    <a href={a.href} target="_blank" rel="noopener noreferrer" className={cls} data-testid={testId}>
                      <Icon className="w-4 h-4" aria-hidden />
                      <span className="flex-1">{a.label}</span>
                    </a>
                  ) : (
                    <Link to={a.href} className={cls} data-testid={testId}>
                      <Icon className="w-4 h-4" aria-hidden />
                      <span className="flex-1">{a.label}</span>
                    </Link>
                  )
                ) : (
                  <button type="button" onClick={a.onClick} disabled={busy !== null} className={cls} data-testid={testId}>
                    <Icon className="w-4 h-4" aria-hidden />
                    <span className="flex-1">{a.label}</span>
                    {busy === a.key && <span className="w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin" aria-hidden />}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      <ConfirmDialog
        open={pending === 'disable'}
        onClose={close}
        onConfirm={disable}
        busy={busy === 'disable'}
        title="Disable this tournament?"
        body={`${t.name} disappears for the public, and its organisers and captains see a "disabled by the platform" notice. Nothing is deleted; you can enable it again.`}
        confirmLabel={live ? 'Disable anyway' : 'Disable'}
        tone="danger"
        testId="confirm-tournament-disable"
      >
        <label className="block space-y-1.5">
          <span className="text-xs text-muted">Reason (optional)</span>
          <input className="tf-input" value={reason} onChange={e => setReason(e.target.value)} maxLength={200} placeholder="Reported content" />
        </label>
        {live && (
          <p className="text-sm text-warn border-l-2 border-warn pl-3" role="alert" data-testid="disable-live-warning">
            Its auction is live right now. Disabling stops it for every captain mid-bid.
          </p>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={pending === 'delete'}
        onClose={close}
        onConfirm={del}
        busy={busy === 'delete'}
        title="Delete this tournament?"
        body={`This permanently deletes ${t.name} with its teams, players, fixtures, captains and uploaded media. It cannot be undone.`}
        confirmLabel="Delete tournament"
        tone="danger"
        typed={{ value: t.name, kind: 'name', label: 'Tournament name' }}
        testId="confirm-tournament-delete"
      />

      <TransferDialog open={pending === 'transfer'} t={t} onClose={close} onDone={owner => onChanged({ ...t, owner })} />
    </div>
  );
};

/** Pick a new owner by searching organiser accounts, then confirm. */
const TransferDialog: React.FC<{
  open: boolean;
  t: PlatformTournamentRow;
  onClose: () => void;
  onDone: (owner: NonNullable<PlatformTournamentRow['owner']>) => void;
}> = ({ open, t, onClose, onDone }) => {
  const { busy, run } = useAction();
  const [q, setQ] = useState('');
  const [results, setResults] = useState<PlatformUserRow[]>([]);
  const [picked, setPicked] = useState<PlatformUserRow | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  const search = normaliseSearch(useDebounced(q));

  useEffect(() => {
    if (!open) {
      setQ('');
      setResults([]);
      setPicked(null);
    }
  }, [open]);

  useEffect(() => {
    if (!open || !search) {
      setResults([]);
      return;
    }
    let live = true;
    platformApi
      .users({ q: search, kind: 'organiser', status: 'active' })
      .then(p => live && (setResults(p.items.filter(u => u.id !== t.owner?.id)), setSearchError(null)))
      .catch(err => live && setSearchError(errorMessage(err)));
    return () => {
      live = false;
    };
  }, [open, search, t.owner?.id]);

  const shown = useMemo(() => results.slice(0, 6), [results]);

  const submit = async () => {
    if (!picked) return;
    const ok = await run('transfer', () => platformApi.transferTournament(t.id, picked.id), {
      done: 'Ownership transferred',
      detail: `${picked.name} now owns ${t.name}${t.owner ? `; ${t.owner.name} stays as co-admin` : ''}.`,
      fail: 'Could not transfer the tournament',
    });
    if (ok) {
      onDone({ id: picked.id, name: picked.name, email: picked.email });
      onClose();
    }
  };

  return (
    <Modal isOpen={open} onClose={onClose} title="Transfer owner" description={t.name} maxWidth="md">
      <div className="space-y-4" data-testid="transfer-dialog">
        <p className="text-sm text-muted">
          Pick an active organiser account. They are added as a member if needed{t.owner ? ` and ${t.owner.name} becomes a co-admin` : ''}.
        </p>
        <input
          className="tf-input"
          type="search"
          value={q}
          onChange={e => {
            setQ(e.target.value);
            setPicked(null);
          }}
          placeholder="Search organisers by name or email"
          aria-label="Search organisers"
          autoFocus
          data-testid="transfer-search"
        />
        {searchError && <p className="text-xs text-bad">{searchError}</p>}
        {search && shown.length === 0 && !searchError && <p className="text-xs text-muted">No active organiser matches.</p>}
        {shown.length > 0 && (
          <ul className="border border-line rounded-card-sm divide-y divide-line max-h-64 overflow-y-auto" role="listbox" aria-label="Organisers">
            {shown.map(u => (
              <li key={u.id}>
                <button
                  type="button"
                  role="option"
                  aria-selected={picked?.id === u.id}
                  onClick={() => setPicked(u)}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 text-left cursor-pointer transition-colors ${picked?.id === u.id ? 'bg-surface-2 shadow-[inset_3px_0_0_var(--accent)]' : 'hover:bg-surface-2'}`}
                  data-testid="transfer-option"
                >
                  <Avatar name={u.name} image={u.image} size={28} />
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-ink truncate">{u.name}</span>
                    <span className="block text-xs text-muted truncate">{u.email}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-1">
          <Button variant="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} disabled={!picked} isLoading={busy === 'transfer'} data-testid="transfer-submit">
            {picked ? `Transfer to ${picked.name}` : 'Transfer'}
          </Button>
        </div>
      </div>
    </Modal>
  );
};

export default PlatformTournamentsPage;
