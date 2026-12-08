import React, { useEffect, useState } from 'react';
import { Download, Link2, QrCode as QrIcon, RefreshCw, ShieldOff, UserPlus } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { Tag, type TagTone } from '@/components/ui/Badge';
import { useToast } from '@/components/ui/Toast';
import { dataService } from '@/lib/supabase/dataService';
import { captainsApi, type CaptainListItem, type InviteLink } from '@/lib/cloudflare/captains';
import { downloadInviteLinks } from '@/lib/import/download';
import { formatPhone, normalizePhone } from '@/lib/phone';
import type { Team } from '@/types/database.types';
import { CaptainPhoneField, InviteLinkCard } from './CaptainLink';

const Field: React.FC<{ label: React.ReactNode; children: React.ReactNode }> = ({ label, children }) => (
  <label className="block">
    <span className="block text-[11px] font-semibold text-muted uppercase tracking-wider mb-1.5">{label}</span>
    {children}
  </label>
);

const fmtDate = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '';

const STATE_TONE: Record<string, TagTone> = { active: 'good', revoked: 'bad', expired: 'warn' };

/**
 * Admin → Captains (Cloudflare backend): create captains, hand out private invite links
 * (copy / share / QR), see link status, regenerate or revoke, export links as CSV, and keep each
 * captain's WhatsApp number (admin-only) for sending links from the Teams page.
 *
 * A captain is a player (migration 0020): creating a captain by name makes the same-name player the
 * captain, or adds a player to the team; the name and number shown are the player's, and editing the
 * number here edits the player's (one number). Accounts not linked to a player say so.
 */
export const CaptainsInvitePage: React.FC = () => {
  const { success, error } = useToast();
  const [captains, setCaptains] = useState<CaptainListItem[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [tournamentId, setTournamentId] = useState('');
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState({ display_name: '', email: '', phone: '', team_id: '' });
  /** The captain whose phone is being edited in its row. */
  const [editingPhone, setEditingPhone] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [shown, setShown] = useState<InviteLink | null>(null);
  /** Links created or regenerated on this page since it was opened (for the CSV export). */
  const [sessionLinks, setSessionLinks] = useState<InviteLink[]>([]);
  const [confirm, setConfirm] = useState<{ kind: 'regenerate' | 'revoke'; captain: CaptainListItem } | null>(null);
  const [exportOpen, setExportOpen] = useState(false);

  const load = async () => {
    try {
      const { tournament } = await dataService.getTournament();
      setTournamentId(tournament.id);
      const [list, allTeams] = await Promise.all([captainsApi.list(tournament.id), dataService.getTeams(tournament.id)]);
      setCaptains(list);
      setTeams(allTeams);
    } catch (e) {
      error('Failed to load captains', (e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const remember = (link: InviteLink) => setSessionLinks(ls => [...ls.filter(l => l.captain_user_id !== link.captain_user_id), link]);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    const phone = normalizePhone(form.phone);
    if (!phone.ok) {
      error('Check the phone number', `Phone ${phone.error}.`);
      return;
    }
    setBusy('create');
    try {
      const link = await captainsApi.create({
        team_id: form.team_id,
        display_name: form.display_name.trim(),
        email: form.email.trim() || undefined,
        phone: phone.value ?? undefined,
      });
      remember(link);
      setShown(link);
      setForm({ display_name: '', email: '', phone: '', team_id: '' });
      await load();
    } catch (err) {
      error('Could not create captain', (err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const runConfirmed = async () => {
    if (!confirm) return;
    const { kind, captain } = confirm;
    setBusy(captain.id);
    try {
      if (kind === 'regenerate') {
        const link = await captainsApi.regenerate(captain.id);
        remember(link);
        setShown(link);
      } else {
        const r = await captainsApi.revoke(captain.id);
        success('Link revoked', `${captain.display_name}'s link no longer works${r.sessions_ended ? `; ${r.sessions_ended} device(s) signed out` : ''}.`);
      }
      setConfirm(null);
      await load();
    } catch (err) {
      error(kind === 'regenerate' ? 'Could not regenerate' : 'Could not revoke', (err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const exportAll = async () => {
    setBusy('export');
    try {
      const links = await captainsApi.regenerateAll(tournamentId);
      if (!links.length) {
        error('No captains yet', 'Create captains or import teams with captain_name first.');
        return;
      }
      setSessionLinks(links);
      downloadInviteLinks(links);
      setExportOpen(false);
      success('Invite links exported', `${links.length} new link(s); the previous links no longer work.`);
      await load();
    } catch (err) {
      error('Export failed', (err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const freeTeams = teams.filter(t => !t.captain_user_id);

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="tf-page-title">Captains</h1>
          <p className="text-xs sm:text-sm text-muted mt-1 max-w-3xl">
            Captains sign in with a private invite link, no password. Send each captain their link (or let them scan the QR code).
            It works on their phone and laptop until you revoke it or it expires after 30 days.
          </p>
        </div>
        <Button variant="secondary" onClick={() => setExportOpen(true)} disabled={!captains.length}>
          <Download className="w-4 h-4" />
          Export invite links CSV
        </Button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-4 items-start">
        <section className="tf-panel">
          <header className="tf-panel-head">
            <h2 className="font-display text-sm font-bold uppercase tracking-wider">New captain</h2>
          </header>
          <form onSubmit={create} className="p-4 sm:p-5 space-y-3.5">
            <Field label={<>Name <span className="text-bad">*</span></>}>
              <input required maxLength={120} value={form.display_name} onChange={e => setForm({ ...form, display_name: e.target.value })} placeholder="Captain's name" className="tf-input w-full" data-testid="captain-name" />
            </Field>
            <Field label={<>Email <span className="text-muted font-normal normal-case tracking-normal">(optional, for your records)</span></>}>
              <input type="email" maxLength={254} value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} placeholder="captain@example.com" className="tf-input w-full" />
            </Field>
            <Field label={<>WhatsApp number <span className="text-muted font-normal normal-case tracking-normal">(optional, saved on the captain's player)</span></>}>
              <input type="tel" inputMode="tel" maxLength={40} value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} placeholder="+91 98765 43210" className="tf-input w-full font-mono" data-testid="captain-new-phone" />
            </Field>
            <Field label={<>Team <span className="text-bad">*</span></>}>
              {loading ? (
                <div className="text-xs text-muted">Loading teams…</div>
              ) : freeTeams.length === 0 ? (
                <div className="text-xs text-warn">Every team has a captain. Add a team first (Teams → Register Team or Import CSV).</div>
              ) : (
                <select required value={form.team_id} onChange={e => setForm({ ...form, team_id: e.target.value })} className="tf-input w-full" data-testid="captain-team">
                  <option value="">Select a team</option>
                  {freeTeams.map(t => (
                    <option key={t.id} value={t.id}>{t.name}</option>
                  ))}
                </select>
              )}
            </Field>
            <p className="text-xs text-muted" data-testid="captain-player-note">
              The captain is one of the players: a player with this name on the team (or on no team) becomes the captain; otherwise a
              player is added to the team. To pick from the list instead, use Make captain on the Players page.
            </p>
            <div className="flex justify-end">
              <Button type="submit" variant="primary" isLoading={busy === 'create'} disabled={!freeTeams.length}>
                <UserPlus className="w-4 h-4" />
                Create captain and link
              </Button>
            </div>
          </form>
        </section>

        <section className="tf-panel">
          <header className="tf-panel-head">
            <h2 className="font-display text-sm font-bold uppercase tracking-wider">Captains and links</h2>
          </header>
          {captains.length === 0 ? (
            <p className="p-5 text-xs text-muted">{loading ? 'Loading…' : 'No captains yet.'}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="tf-table w-full text-sm" data-testid="captains-table">
                <thead>
                  <tr className="text-left text-[11px] uppercase tracking-wider text-muted">
                    <th className="px-4 py-2.5 font-semibold">Captain</th>
                    <th className="px-3 py-2.5 font-semibold">Link</th>
                    <th className="px-4 py-2.5 font-semibold text-right"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {captains.map(c => (
                    <tr key={c.id} className="border-t border-line align-top" data-captain={c.display_name}>
                      <td className="px-4 py-2.5">
                        <div className="font-semibold text-ink">{c.display_name}</div>
                        <div className="text-xs text-muted">
                          {c.team_name ?? 'No team'}
                          {c.email ? ` · ${c.email}` : ''}
                          {!c.player_id && (
                            <span
                              className="text-warn"
                              title="This sign-in is not linked to a player. Use Make captain on the Players page to give the team a captain from its squad."
                              data-testid="captain-no-player"
                            >
                              {' '}· no player
                            </span>
                          )}
                        </div>
                        <div className="mt-1 text-xs" data-testid="captain-phone">
                          {editingPhone === c.id ? (
                            <CaptainPhoneField
                              captain={c}
                              compact
                              onSaved={phone => {
                                setCaptains(cs => cs.map(x => (x.id === c.id ? { ...x, phone } : x)));
                                setEditingPhone(null);
                              }}
                            />
                          ) : (
                            <button
                              type="button"
                              onClick={() => setEditingPhone(c.id)}
                              className="cursor-pointer font-mono text-muted underline decoration-dotted underline-offset-2 hover:text-ink"
                              title={c.phone ? 'Change the WhatsApp number' : 'Add a WhatsApp number, to send the link from the Teams page'}
                              data-testid="captain-phone-edit"
                            >
                              {c.phone ? formatPhone(c.phone) : '+ Add WhatsApp number'}
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-xs">
                        {c.invite ? (
                          <>
                            <Tag tone={STATE_TONE[c.invite.state]} data-testid="invite-state">{c.invite.state}</Tag>
                            <div className="text-muted mt-1">
                              {c.invite.state === 'active' && <>until {fmtDate(c.invite.expires_at)} · </>}
                              {c.invite.use_count ? `used ${c.invite.use_count}×, last ${fmtDate(c.invite.last_used_at)}` : 'not used yet'}
                              {c.active_sessions > 0 && <> · {c.active_sessions} device{c.active_sessions === 1 ? '' : 's'} signed in</>}
                            </div>
                          </>
                        ) : (
                          <Tag tone="muted">no link</Tag>
                        )}
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="flex justify-end gap-1.5">
                          <Button size="sm" variant="secondary" onClick={() => setConfirm({ kind: 'regenerate', captain: c })} disabled={busy === c.id} title="New link; the old one stops working">
                            <RefreshCw className="w-3.5 h-3.5" />
                            {c.invite ? 'Regenerate' : 'Create link'}
                          </Button>
                          {c.invite?.state === 'active' && (
                            <Button size="sm" variant="danger" onClick={() => setConfirm({ kind: 'revoke', captain: c })} disabled={busy === c.id}>
                              <ShieldOff className="w-3.5 h-3.5" />
                              Revoke
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      <Modal isOpen={!!shown} onClose={() => setShown(null)} title="Invite link" description="Copy it, share it, or let the captain scan the code." maxWidth="lg">
        {shown && <InviteLinkCard link={shown} />}
      </Modal>

      <Modal
        isOpen={!!confirm}
        onClose={() => setConfirm(null)}
        title={confirm?.kind === 'revoke' ? 'Revoke link?' : confirm?.captain.invite ? 'Regenerate link?' : 'Create link?'}
        maxWidth="sm"
      >
        {confirm && (
          <div className="space-y-4 text-sm">
            <p className="text-muted">
              {confirm.kind === 'revoke'
                ? `${confirm.captain.display_name}'s link stops working and the devices signed in with it are signed out. You can create a new link later.`
                : confirm.captain.invite
                  ? `${confirm.captain.display_name} gets a new link. The current link stops working and devices signed in with it are signed out.`
                  : `Create an invite link for ${confirm.captain.display_name}.`}
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setConfirm(null)}>Cancel</Button>
              <Button variant={confirm.kind === 'revoke' ? 'danger' : 'primary'} onClick={runConfirmed} isLoading={busy === confirm.captain.id} data-testid="confirm-action">
                {confirm.kind === 'revoke' ? 'Revoke' : confirm.captain.invite ? 'Regenerate' : 'Create link'}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal isOpen={exportOpen} onClose={() => setExportOpen(false)} title="Export invite links" maxWidth="md">
        <div className="space-y-4 text-sm">
          <p className="text-muted">
            Links are stored only as fingerprints, so existing links cannot be read back. Export the links created on this page, or
            issue new links for every captain.
          </p>
          <div className="flex flex-col gap-2">
            <Button variant="secondary" disabled={!sessionLinks.length} onClick={() => { downloadInviteLinks(sessionLinks); setExportOpen(false); }}>
              <Link2 className="w-4 h-4" />
              Links created on this page ({sessionLinks.length})
            </Button>
            <Button variant="danger" onClick={exportAll} isLoading={busy === 'export'}>
              <QrIcon className="w-4 h-4" />
              New links for all {captains.filter(c => c.team_id).length} captains (old links stop working)
            </Button>
          </div>
          <p className="text-xs text-muted">The CSV holds sign-in links: send each captain their own and delete the file afterwards.</p>
        </div>
      </Modal>
    </div>
  );
};

export default CaptainsInvitePage;
