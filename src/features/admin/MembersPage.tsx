import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, Copy, UserPlus } from 'lucide-react';
import { dataService } from '@/lib/supabase/dataService';
import { useToast } from '@/components/ui/Toast';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { Tag } from '@/components/ui/Badge';
import { Stagger, Reveal } from '@/components/ui/Reveal';
import { useTournament } from '@/features/tournament/TournamentContext';
import { useAuth } from '@/features/authentication/AuthContext';
import { NotSupported } from '@/lib/tournament/errors';
import { APP_LIMITS } from '@/lib/tournament/limits';
import type { Member, MemberInvite, MemberInviteLink } from '@/types/tenancy';
import { RefereesPanel } from '@/features/referee/RefereesPanel';

const fmtDate = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
};

/** Admin -> Members: the owner and co-admins. Only the owner invites, revokes and removes. */
export const MembersPage: React.FC = () => {
  const { success, info, error } = useToast();
  const navigate = useNavigate();
  const { config, refresh } = useAuth();
  const { tournament, isOwner } = useTournament();
  const limit = config?.limits?.co_admins_per_tournament ?? APP_LIMITS.co_admins_per_tournament;

  const [members, setMembers] = useState<Member[]>([]);
  const [invites, setInvites] = useState<MemberInvite[]>([]);
  const [loading, setLoading] = useState(true);
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [shown, setShown] = useState<MemberInviteLink | null>(null);
  const [copied, setCopied] = useState(false);
  const [removing, setRemoving] = useState<Member | null>(null);

  /** NotSupported (offline demo) is a note; anything else an error. */
  const report = (title: string, err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    if (err instanceof NotSupported) info(message);
    else error(title, message);
  };

  const load = useCallback(async () => {
    try {
      const list = await dataService.listMembers(tournament.id);
      setMembers(list.members);
      setInvites(list.invites);
    } catch (err) {
      report('Failed to load members', err);
    } finally {
      setLoading(false);
    }
  }, [tournament.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    void load();
  }, [load]);

  const owner = members.find((m) => m.role === 'owner');
  const coAdmins = members.filter((m) => m.role === 'admin');
  const ordered = owner ? [owner, ...coAdmins] : coAdmins;
  const visibleInvites = invites.filter((i) => i.state === 'active' || i.state === 'expired');
  const atLimit = coAdmins.length >= limit;

  const createInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('invite');
    try {
      const link = await dataService.createMemberInvite(tournament.id, label.trim() || undefined);
      setShown(link);
      setCopied(false);
      setLabel('');
      await load();
    } catch (err) {
      report('Could not create the invite', err);
    } finally {
      setBusy(null);
    }
  };

  const copy = async () => {
    if (!shown) return;
    try {
      await navigator.clipboard.writeText(shown.url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      error('Could not copy', 'Select the link and copy it by hand.');
    }
  };

  const revoke = async (invite: MemberInvite) => {
    setBusy(invite.id);
    try {
      await dataService.revokeMemberInvite(tournament.id, invite.id);
      if (shown?.id === invite.id) setShown(null);
      success('Invite revoked', 'That link no longer works.');
      await load();
    } catch (err) {
      report('Could not revoke the invite', err);
    } finally {
      setBusy(null);
    }
  };

  const confirmRemove = async () => {
    if (!removing) return;
    const target = removing;
    setBusy(target.user_id);
    try {
      await dataService.removeMember(tournament.id, target.user_id);
      setRemoving(null);
      if (target.is_you) {
        success('You left the tournament');
        await refresh();
        navigate('/dashboard', { replace: true });
        return;
      }
      success('Co-admin removed', `${target.display_name} can no longer manage ${tournament.name}.`);
      await load();
    } catch (err) {
      report('Could not remove the member', err);
    } finally {
      setBusy(null);
    }
  };

  if (loading) {
    return (
      <div className="py-20 flex flex-col items-center justify-center gap-3" data-testid="members-page">
        <div className="w-10 h-10 rounded-full border-2 border-line border-t-accent animate-spin" />
        <p className="text-muted font-mono text-xs uppercase tracking-widest">Loading members...</p>
      </div>
    );
  }

  return (
    <div className="space-y-5 max-w-3xl" data-testid="members-page">
      <div>
        <h1 className="tf-page-title">Members</h1>
        <p className="text-xs sm:text-sm text-muted mt-1.5 max-w-2xl">
          The owner and co-admins who run {tournament.name}. Co-admins manage everything except the link, visibility,
          members and deleting the tournament.
        </p>
      </div>

      <Stagger className="space-y-5">
        <Reveal>
          <section className="tf-panel">
            <header className="tf-panel-head">
              <span>Owner and co-admins</span>
              <span className="font-mono text-[11px] text-muted tabular-nums" data-testid="members-count">
                {coAdmins.length} of {limit} co-admins
              </span>
            </header>
            {ordered.length === 0 ? (
              <p className="px-5 py-8 text-center text-sm text-muted">No members to show.</p>
            ) : (
              <ul className="divide-y divide-line">
                {ordered.map((m) => (
                  <li
                    key={m.user_id}
                    data-testid="member-row"
                    data-role={m.role}
                    className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 sm:px-5 py-3.5"
                  >
                    <div className="min-w-0 flex-1 basis-48">
                      <p className="font-semibold text-ink truncate flex items-center gap-2">
                        <span className="truncate">{m.display_name}</span>
                        {m.is_you && <span className="tf-label shrink-0">You</span>}
                      </p>
                      <p className="text-xs text-muted truncate">{m.email ?? 'No email'}</p>
                    </div>
                    <Tag tone={m.role === 'owner' ? 'accent' : 'muted'}>{m.role === 'owner' ? 'Owner' : 'Co-admin'}</Tag>
                    <span className="text-xs font-mono text-muted tabular-nums w-24 sm:text-right">{fmtDate(m.created_at)}</span>
                    <div className="w-20 flex justify-end">
                      {isOwner && m.role === 'admin' && (
                        <Button variant="ghost" size="sm" onClick={() => setRemoving(m)} disabled={busy === m.user_id} data-testid="member-remove">
                          Remove
                        </Button>
                      )}
                      {!isOwner && m.is_you && m.role === 'admin' && (
                        <Button variant="ghost" size="sm" onClick={() => setRemoving(m)} data-testid="members-leave">
                          Leave
                        </Button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </Reveal>

        {isOwner && (
          <Reveal>
            <section className="tf-panel">
              <header className="tf-panel-head">
                <span>Invite a co-admin</span>
              </header>
              <div className="p-4 sm:p-5 space-y-4">
                <form onSubmit={createInvite} className="flex flex-col sm:flex-row gap-2">
                  <input
                    value={label}
                    onChange={(e) => setLabel(e.target.value)}
                    maxLength={60}
                    placeholder="Who is it for? (optional)"
                    aria-label="Invite label"
                    disabled={atLimit}
                    className="tf-input flex-1 min-w-0"
                    data-testid="members-invite-label"
                  />
                  <Button type="submit" variant="primary" isLoading={busy === 'invite'} disabled={atLimit} data-testid="members-invite">
                    <UserPlus className="w-4 h-4" />
                    Invite co-admin
                  </Button>
                </form>
                {atLimit && <p className="text-xs text-warn">This tournament has its {limit} co-admins. Remove one to invite someone else.</p>}

                {shown && (
                  <div className="border border-line rounded-[var(--radius-sm)] bg-bg p-3 space-y-2" data-testid="members-link-panel">
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        readOnly
                        value={shown.url}
                        onFocus={(e) => e.currentTarget.select()}
                        aria-label="Invite link"
                        className="tf-input flex-1 min-w-0 font-mono text-xs"
                        data-testid="members-link"
                      />
                      <Button type="button" variant="secondary" onClick={copy} data-testid="members-link-copy">
                        {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                        {copied ? 'Copied' : 'Copy'}
                      </Button>
                    </div>
                    <p className="text-xs text-muted">
                      Send it privately. Whoever opens it and signs in becomes a co-admin until{' '}
                      {fmtDate(shown.expires_at)}.{' '}
                      <strong className="text-warn">It is shown only now.</strong> If it gets lost, revoke it and make a new one.
                    </p>
                  </div>
                )}

                {visibleInvites.length > 0 && (
                  <div>
                    <p className="tf-label mb-1">Pending invites</p>
                    <ul className="divide-y divide-line">
                      {visibleInvites.map((inv) => (
                        <li key={inv.id} data-testid="invite-row" className="flex items-center gap-3 py-2.5">
                          <div className="min-w-0 flex-1">
                            <p className="text-sm text-ink truncate">{inv.label || 'Co-admin invite'}</p>
                            <p className="text-xs text-muted">
                              {inv.state === 'expired' ? 'Expired' : 'Expires'} {fmtDate(inv.expires_at)}
                            </p>
                          </div>
                          {inv.state === 'expired' && <Tag tone="warn">Expired</Tag>}
                          <Button variant="ghost" size="sm" onClick={() => revoke(inv)} isLoading={busy === inv.id} data-testid="invite-revoke">
                            Revoke
                          </Button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </section>
          </Reveal>
        )}
        {/* Referees (match day): private sign-in links for the referee console */}
        <Reveal>
          <RefereesPanel />
        </Reveal>
      </Stagger>

      <Modal
        isOpen={removing !== null}
        onClose={() => setRemoving(null)}
        title={removing?.is_you ? 'Leave this tournament?' : 'Remove co-admin?'}
        description={
          removing?.is_you
            ? 'You lose access to its admin screens. The owner can invite you again.'
            : `${removing?.display_name ?? 'They'} loses access to the admin screens right away.`
        }
        maxWidth="sm"
      >
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={() => setRemoving(null)}>
            Cancel
          </Button>
          <Button type="button" variant="danger" size="sm" onClick={confirmRemove} isLoading={busy === removing?.user_id} data-testid="member-remove-confirm">
            {removing?.is_you ? 'Leave' : 'Remove'}
          </Button>
        </div>
      </Modal>
    </div>
  );
};

export default MembersPage;
