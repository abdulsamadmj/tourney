import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Copy, Flag, UserPlus } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { useTournament } from '@/features/tournament/TournamentContext';
import { liveApi } from '@/lib/matchday/liveApi';
import type { RefereeLink, RefereeSummary } from '@/lib/matchday/refereeTypes';

const fmt = (iso: string | null) => {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
};

/**
 * Admin -> Members: referees (docs/design/MATCHDAY.md). A referee signs in with a private link and
 * runs every match of the tournament from the referee console; no captain or admin rights.
 * "Copy link" makes a fresh link each time (links are stored hashed, shown once); older ones keep
 * working. Revoke ends every link and signs the referee out. The owner and co-admins manage them.
 */
export const RefereesPanel: React.FC = () => {
  const { tournament, path } = useTournament();
  const toast = useToast();
  const [list, setList] = useState<RefereeSummary[] | null>(null);
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [shown, setShown] = useState<RefereeLink | null>(null);
  const [copied, setCopied] = useState(false);
  const [revoking, setRevoking] = useState<RefereeSummary | null>(null);

  const load = useCallback(async () => {
    try {
      setList(await liveApi.listReferees(tournament.id));
    } catch (e) {
      setList([]);
      toast.error('Could not load the referees', e instanceof Error ? e.message : String(e));
    }
  }, [tournament.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    void load();
  }, [load]);

  const copyText = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('create');
    try {
      const link = await liveApi.createReferee(tournament.id, label.trim() || undefined);
      setShown(link);
      setLabel('');
      await copyText(link.url);
      await load();
    } catch (err) {
      toast.error('Could not add the referee', err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const copyLink = async (r: RefereeSummary) => {
    setBusy(r.user_id);
    try {
      const link = await liveApi.refereeLink(tournament.id, r.user_id);
      setShown(link);
      await copyText(link.url);
      await load();
    } catch (err) {
      toast.error('Could not make a link', err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const revoke = async () => {
    if (!revoking) return;
    const r = revoking;
    setBusy(r.user_id);
    try {
      await liveApi.revokeReferee(tournament.id, r.user_id);
      if (shown?.user_id === r.user_id) setShown(null);
      setRevoking(null);
      toast.success('Referee revoked', `${r.label}'s links stopped working.`);
      await load();
    } catch (err) {
      toast.error('Could not revoke', err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="tf-panel" data-testid="referees-panel">
      <header className="tf-panel-head">
        <span className="flex items-center gap-2">
          <Flag className="w-4 h-4" /> Referees
        </span>
        <Link to={path('/referee')} className="text-[11px] font-mono text-muted hover:text-ink" data-testid="referees-open-console">
          Open referee console
        </Link>
      </header>
      <div className="p-4 sm:p-5 space-y-4">
        <p className="text-xs text-muted">
          Referees run matches from their phone: kick-off, clock, goals, cards and the final whistle. They get a private sign-in link and no
          other rights. You can referee too, from the console.
        </p>
        <form onSubmit={create} className="flex flex-col sm:flex-row gap-2">
          <input
            value={label}
            onChange={e => setLabel(e.target.value)}
            maxLength={60}
            placeholder="Name, e.g. Pitch 1 referee"
            aria-label="Referee name"
            className="tf-input flex-1 min-w-0"
            data-testid="referees-label"
          />
          <Button type="submit" variant="primary" isLoading={busy === 'create'} data-testid="referees-add">
            <UserPlus className="w-4 h-4" />
            Add referee
          </Button>
        </form>

        {shown && (
          <div className="border border-line rounded-[var(--radius-sm)] bg-bg p-3 space-y-2" data-testid="referees-link-panel">
            <div className="flex flex-col sm:flex-row gap-2">
              <input readOnly value={shown.url} onFocus={e => e.currentTarget.select()} aria-label="Referee link" className="tf-input flex-1 min-w-0 font-mono text-xs" data-testid="referees-link" />
              <Button type="button" variant="secondary" onClick={() => copyText(shown.url)} data-testid="referees-link-copy">
                {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                {copied ? 'Copied' : 'Copy'}
              </Button>
            </div>
            <p className="text-xs text-muted">
              Link for <strong className="text-ink">{shown.label}</strong>. Send it privately: whoever opens it can run this tournament's matches. It is
              shown only now; use Copy link for another one.
            </p>
          </div>
        )}

        {list === null ? (
          <p className="text-sm text-muted">Loading referees...</p>
        ) : list.length === 0 ? (
          <p className="text-sm text-muted">No referees yet.</p>
        ) : (
          <ul className="divide-y divide-line" data-testid="referees-list">
            {list.map(r => (
              <li key={r.user_id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5" data-testid="referee-row">
                <div className="min-w-0 flex-1 basis-40">
                  <p className="text-sm font-semibold text-ink truncate">{r.label}</p>
                  <p className="text-xs text-muted">
                    {r.active_sessions > 0 ? 'Signed in' : 'Not signed in'}
                    {r.last_used_at ? ` · last used ${fmt(r.last_used_at)}` : ''}
                    {r.active_links === 0 ? ' · no working link' : ''}
                  </p>
                </div>
                <Button variant="secondary" size="sm" onClick={() => copyLink(r)} isLoading={busy === r.user_id} data-testid="referee-copy">
                  <Copy className="w-4 h-4" /> Copy link
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setRevoking(r)} data-testid="referee-revoke">
                  Revoke
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <Modal isOpen={revoking !== null} onClose={() => setRevoking(null)} title="Revoke this referee?" description={`${revoking?.label ?? 'They'} is signed out and every link stops working.`} maxWidth="sm">
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={() => setRevoking(null)}>
            Cancel
          </Button>
          <Button type="button" variant="danger" size="sm" onClick={revoke} isLoading={busy === revoking?.user_id} data-testid="referee-revoke-confirm">
            Revoke
          </Button>
        </div>
      </Modal>
    </section>
  );
};

export default RefereesPanel;
