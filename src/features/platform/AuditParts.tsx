import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown } from 'lucide-react';
import { Tag } from '@/components/ui/Badge';
import type { AuditEntry } from '@/types/platform';
import { actionLabel, actionTone, detailJson, formatDateTime, formatRelative } from './format';

/** Where an audit target lives in the console (null when there is nowhere to go). */
export function auditTargetHref(e: Pick<AuditEntry, 'target_type' | 'target_id' | 'target_label' | 'action'>): string | null {
  if (!e.target_id) return e.target_type === 'setting' ? '/platform/settings' : null;
  switch (e.target_type) {
    case 'user':
      return e.action === 'user.delete' ? null : `/platform/users/${encodeURIComponent(e.target_id)}`;
    case 'tournament':
      return e.action === 'tournament.delete' ? null : `/platform/tournaments?q=${encodeURIComponent(e.target_label ?? e.target_id)}`;
    case 'setting':
      return '/platform/settings';
    default:
      return null;
  }
}

export const AuditTarget: React.FC<{ entry: AuditEntry; className?: string }> = ({ entry, className = '' }) => {
  const label = entry.target_label || entry.target_id || '';
  if (!label) return <span className={`text-muted ${className}`}>-</span>;
  const href = auditTargetHref(entry);
  return href ? (
    <Link to={href} className={`text-ink underline decoration-line underline-offset-2 hover:decoration-accent break-words ${className}`}>
      {label}
    </Link>
  ) : (
    <span className={`text-ink break-words ${className}`}>{label}</span>
  );
};

export const AuditAction: React.FC<{ action: string }> = ({ action }) => <Tag tone={actionTone(action)}>{actionLabel(action)}</Tag>;

export const DetailJson: React.FC<{ detail: AuditEntry['detail'] }> = ({ detail }) => {
  const json = detailJson(detail);
  if (!json) return <p className="text-xs text-muted">No details.</p>;
  return (
    <pre className="text-[11.5px] leading-relaxed font-mono text-ink bg-bg border border-line rounded-card-sm p-3 overflow-x-auto max-w-full whitespace-pre-wrap break-all" data-testid="audit-detail-json">
      {json}
    </pre>
  );
};

/** Compact audit row for lists (overview, a user's activity). */
export const AuditLine: React.FC<{ entry: AuditEntry; now?: number; showActor?: boolean }> = ({ entry, now, showActor = true }) => {
  const [open, setOpen] = useState(false);
  const hasDetail = !!detailJson(entry.detail);
  return (
    <li className="px-4 py-3" data-testid="audit-line">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <AuditAction action={entry.action} />
            <AuditTarget entry={entry} className="text-sm" />
          </div>
          {showActor && <p className="text-xs text-muted truncate">by {entry.actor_email ?? 'the system'}</p>}
        </div>
        <time className="text-[11px] font-mono text-muted tabular-nums shrink-0 pt-0.5" dateTime={entry.at} title={formatDateTime(entry.at)}>
          {formatRelative(entry.at, now)}
        </time>
        {hasDetail && (
          <button
            type="button"
            onClick={() => setOpen(o => !o)}
            aria-expanded={open}
            aria-label={open ? 'Hide details' : 'Show details'}
            className="tf-btn tf-btn-quiet tf-btn-sm !px-1.5 !h-6 -mt-0.5 shrink-0"
          >
            <ChevronDown className={`transition-transform ${open ? 'rotate-180' : ''}`} />
          </button>
        )}
      </div>
      {open && (
        <div className="mt-2">
          <DetailJson detail={entry.detail} />
        </div>
      )}
    </li>
  );
};
