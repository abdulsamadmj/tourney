import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRight, ChevronDown, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { platformApi } from '@/lib/cloudflare/platform';
import type { AuditEntry } from '@/types/platform';
import { AuditAction, AuditTarget, DetailJson, auditTargetHref } from './AuditParts';
import {
  actionLabel,
  auditFilterFromParams,
  auditQuery,
  AUDIT_ACTIONS,
  AUDIT_GROUPS,
  EMPTY_AUDIT_FILTER,
  filterAudit,
  formatDateTime,
  formatRelative,
  isAuditFilterEmpty,
  type AuditFilter,
} from './format';
import { usePagedList } from './usePagedList';
import { EmptyState, ErrorState, LoadMore, LoadingRows, useDebounced } from './ui';

/** Under the relative time: the full date and time, or only the time when the first line is already the date. */
function secondLine(at: string, now: number): string {
  const full = formatDateTime(at).replace(' UTC', '');
  const rel = formatRelative(at, now);
  return full.startsWith(rel) ? full.slice(rel.length + 2) : full;
}

/**
 * The API filters actors by user id. A pinned actor (clicked in a row, or `?actor=<id>`) is used as is;
 * a typed email is looked up and used when exactly one account has it. Otherwise the text only
 * narrows the loaded rows.
 */
function useActorId(text: string, pinned: string | null): string | null {
  const [found, setFound] = useState<string | null>(null);
  useEffect(() => {
    setFound(null);
    const t = text.trim().toLowerCase();
    if (pinned || !t.includes('@') || t.length < 3) return;
    let live = true;
    platformApi
      .users({ q: t.slice(0, 80) })
      .then(p => {
        const exact = p.items.filter(u => (u.email ?? '').toLowerCase() === t);
        if (live && exact.length === 1) setFound(exact[0].id);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [text, pinned]);
  return pinned ?? found;
}

/**
 * /platform/audit: every console write and sign-up, newest first, 100 per page. Filter by action,
 * actor, target and date; each row expands to its details JSON.
 */
export const PlatformAuditPage: React.FC = () => {
  const [params] = useSearchParams();
  const [filter, setFilter] = useState<AuditFilter>(() => auditFilterFromParams(params));
  /** Actor user id chosen exactly (a click on an actor, or `?actor=`). Typing clears it. */
  const [actorPin, setActorPin] = useState<string | null>(() => params.get('actor') || null);
  const [openId, setOpenId] = useState<number | null>(null);
  const settled = useDebounced(filter, 300);
  const actorId = useActorId(settled.actor, actorPin);
  const query = useMemo(() => auditQuery(settled, actorId), [settled, actorId]);

  const fetchPage = useCallback((cursor?: string) => platformApi.audit({ ...query, cursor }), [query]);
  const list = usePagedList<AuditEntry>(JSON.stringify(query), fetchPage);
  const rows = useMemo(() => filterAudit(list.rows, settled, actorId), [list.rows, settled, actorId]);
  const now = useMemo(() => Date.now(), [list.rows]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = <K extends keyof AuditFilter>(k: K, v: AuditFilter[K]) => {
    if (k === 'actor') setActorPin(null);
    setFilter(f => ({ ...f, [k]: v }));
  };
  const pinActor = (e: AuditEntry) => {
    if (!e.actor_user_id) return;
    setActorPin(e.actor_user_id);
    setFilter(f => ({ ...f, actor: e.actor_email ?? e.actor_user_id ?? '' }));
  };
  const clear = () => {
    setActorPin(null);
    setFilter(EMPTY_AUDIT_FILTER);
  };
  const toggle = (id: number) => setOpenId(o => (o === id ? null : id));

  return (
    <div className="space-y-4" data-testid="platform-audit">
      <form className="tf-panel p-3 sm:p-4 grid grid-cols-2 lg:grid-cols-[1.3fr_1fr_1fr_0.8fr_0.8fr_auto] gap-2 sm:gap-3 items-end" onSubmit={e => e.preventDefault()} aria-label="Filter the audit log">
        <label className="col-span-2 lg:col-span-1 space-y-1">
          <span className="tf-label !text-[9.5px]">Action</span>
          <select className="tf-input" value={filter.action} onChange={e => set('action', e.target.value as AuditFilter['action'])} data-testid="audit-filter-action">
            <option value="">All actions</option>
            <optgroup label="Groups">
              {AUDIT_GROUPS.map(g => (
                <option key={g.value} value={g.value}>
                  {g.label}
                </option>
              ))}
            </optgroup>
            <optgroup label="One action">
              {AUDIT_ACTIONS.map(a => (
                <option key={a} value={a}>
                  {actionLabel(a)}
                </option>
              ))}
            </optgroup>
          </select>
        </label>
        <label className="space-y-1 min-w-0">
          <span className="tf-label !text-[9.5px]">Actor</span>
          <input className="tf-input" value={filter.actor} onChange={e => set('actor', e.target.value)} placeholder="Email" data-testid="audit-filter-actor" title={actorId ? 'Matched to one account' : undefined} />
        </label>
        <label className="space-y-1 min-w-0">
          <span className="tf-label !text-[9.5px]">Target</span>
          <input className="tf-input" value={filter.target} onChange={e => set('target', e.target.value)} placeholder="Name, or user:<id>" title="Free text matches loaded rows; user:<id>, tournament:<id> or a bare type filter the whole log." data-testid="audit-filter-target" />
        </label>
        <label className="space-y-1 min-w-0">
          <span className="tf-label !text-[9.5px]">From</span>
          <input className="tf-input" type="date" value={filter.from} onChange={e => set('from', e.target.value)} data-testid="audit-filter-from" />
        </label>
        <label className="space-y-1 min-w-0">
          <span className="tf-label !text-[9.5px]">To</span>
          <input className="tf-input" type="date" value={filter.to} onChange={e => set('to', e.target.value)} data-testid="audit-filter-to" />
        </label>
        <div className="col-span-2 lg:col-span-1 flex justify-end">
          <Button type="button" variant="quiet" size="sm" onClick={clear} disabled={isAuditFilterEmpty(filter)} data-testid="audit-filter-clear">
            <X className="w-3.5 h-3.5" /> Clear
          </Button>
        </div>
      </form>

      {list.error && !list.rows.length ? (
        <ErrorState message={`Could not load the audit log. ${list.error}`} onRetry={() => void list.reload()} />
      ) : (
        <section className="tf-panel overflow-hidden" aria-label="Audit entries" aria-busy={list.loading}>
          {list.loading && !list.rows.length ? (
            <LoadingRows rows={8} />
          ) : rows.length === 0 ? (
            <>
              <EmptyState title="No entries" hint={isAuditFilterEmpty(settled) ? 'Nothing has been recorded yet.' : 'Nothing matches these filters on the loaded pages.'} />
              {list.hasMore && <LoadMore shown={0} more busy={list.loadingMore} onMore={() => void list.loadMore()} noun="entries" />}
            </>
          ) : (
            <>
              <table className={`tf-table hidden md:table table-fixed ${list.loading ? 'opacity-60' : ''}`}>
                <colgroup>
                  <col className="w-[150px]" />
                  <col className="w-[24%]" />
                  <col className="w-[22%]" />
                  <col />
                  <col className="w-[56px]" />
                </colgroup>
                <thead>
                  <tr>
                    <th>When</th>
                    <th>Actor</th>
                    <th>Action</th>
                    <th>Target</th>
                    <th aria-label="Details" />
                  </tr>
                </thead>
                <tbody>
                  {rows.map(e => {
                    const open = openId === e.id;
                    return (
                      <React.Fragment key={e.id}>
                        <tr data-testid="audit-row" onClick={() => toggle(e.id)} className={`cursor-pointer ${open ? '[&>td]:!bg-surface-2' : ''}`}>
                          <td className="whitespace-nowrap">
                            <time dateTime={e.at} title={formatDateTime(e.at)} className="block text-ink">
                              {formatRelative(e.at, now)}
                            </time>
                            <span className="block text-[11px] text-muted font-mono">{secondLine(e.at, now)}</span>
                          </td>
                          <td className="truncate" onClick={ev => ev.stopPropagation()}>
                            {e.actor_user_id ? (
                              <button
                                type="button"
                                onClick={() => pinActor(e)}
                                className="text-ink hover:underline underline-offset-2 cursor-pointer text-left truncate max-w-full"
                                title="Show only this actor"
                                data-testid="audit-actor"
                              >
                                {e.actor_email ?? e.actor_user_id}
                              </button>
                            ) : (
                              <span className="text-muted">System</span>
                            )}
                            {e.ip && <span className="block text-[11px] text-muted font-mono truncate">{e.ip}</span>}
                          </td>
                          <td>
                            <AuditAction action={e.action} />
                          </td>
                          <td className="truncate" onClick={ev => ev.stopPropagation()}>
                            <AuditTarget entry={e} />
                            {e.target_type && <span className="block text-[11px] text-muted">{e.target_type}</span>}
                          </td>
                          <td className="text-right">
                            <button
                              type="button"
                              onClick={ev => {
                                ev.stopPropagation();
                                toggle(e.id);
                              }}
                              aria-expanded={open}
                              aria-label={open ? 'Hide details' : 'Show details'}
                              className="tf-btn tf-btn-quiet tf-btn-sm !px-1.5"
                              data-testid="audit-expand"
                            >
                              <ChevronDown className={`transition-transform ${open ? 'rotate-180' : ''}`} />
                            </button>
                          </td>
                        </tr>
                        {open && (
                          <tr className="[&>td]:!bg-surface-2 hover:!bg-transparent">
                            <td colSpan={5} className="!pt-0">
                              <DetailJson detail={e.detail} />
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>

              <ul className={`md:hidden divide-y divide-line ${list.loading ? 'opacity-60' : ''}`}>
                {rows.map(e => {
                  const open = openId === e.id;
                  return (
                    <li key={e.id} className="px-4 py-3" data-testid="audit-row">
                      <button type="button" onClick={() => toggle(e.id)} aria-expanded={open} className="w-full text-left cursor-pointer space-y-1.5">
                        <span className="flex items-center gap-2">
                          <span className="flex-1 min-w-0">
                            <AuditAction action={e.action} />
                          </span>
                          <time className="text-[11px] font-mono text-muted shrink-0" dateTime={e.at}>
                            {formatRelative(e.at, now)}
                          </time>
                          <ChevronDown className={`w-4 h-4 text-muted shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
                        </span>
                        <span className="block text-sm text-ink break-words">{e.target_label || e.target_id || '-'}</span>
                        <span className="block text-xs text-muted truncate">by {e.actor_email ?? 'System'}</span>
                      </button>
                      {open && (
                        <div className="mt-2 space-y-2">
                          <p className="text-[11px] text-muted font-mono">
                            {formatDateTime(e.at)}
                            {e.ip ? ` · ${e.ip}` : ''}
                          </p>
                          {auditTargetHref(e) && (
                            <Link to={auditTargetHref(e)!} className="inline-flex items-center gap-1 text-xs text-ink underline decoration-line underline-offset-2">
                              Open {e.target_type ?? 'target'} <ArrowRight className="w-3 h-3" aria-hidden />
                            </Link>
                          )}
                          <DetailJson detail={e.detail} />
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
              <LoadMore shown={rows.length} more={list.hasMore} busy={list.loadingMore} onMore={() => void list.loadMore()} noun={rows.length === 1 ? 'entry' : 'entries'} />
            </>
          )}
        </section>
      )}
    </div>
  );
};

export default PlatformAuditPage;
