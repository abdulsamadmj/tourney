import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { dataService } from '@/lib/supabase/dataService';
import { useToast } from '@/components/ui/Toast';
import type { Team, TeamMember, Profile } from '@/types/database.types';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { PlayerCard } from '@/components/ui/PlayerCard';
import { Plus, Edit2, Trash2, Eye, AlertTriangle, Copy, Link2 } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { FileSpreadsheet } from 'lucide-react';
import { CsvImportDialog } from '@/features/admin/import/CsvImportDialog';
import { ImageUploadField } from '@/components/ui/ImageUploadField';
import type { UploadProgressFn } from '@/lib/media/upload';
import { useResolvedBadge } from '@/features/auction/live/teamBadge';
import { BadgeImage, badgeAttrs } from '@/features/auction/console/TeamBadge';
import { BACKEND } from '@/lib/backend';
import { useTournament } from '@/features/tournament/TournamentContext';
import { CaptainLinkDialog, CaptainWhatsAppButton, copyPendingText, useCaptainLinks, type CaptainContact } from './CaptainLink';

/** Captain sign-in links live on the Worker (invite links); the offline demo and Supabase have none. */
const CAN_SHARE_LINKS = BACKEND === 'cloudflare';

/**
 * The team's logo as it is (no frame: max 40px high, natural aspect ratio, a wordmark up to 64px
 * wide), else its initial on a square edged in the team colour (also when the logo fails to load).
 */
const TeamLogoCell: React.FC<{ team: Team }> = ({ team }) => {
  const badge = useResolvedBadge(team);
  if (badge.kind === 'logo') {
    return (
      <span className="h-10 flex items-center justify-center flex-shrink-0" style={{ width: badge.aspect > 1.3 ? 64 : 40 }} {...badgeAttrs(badge)}>
        <BadgeImage badge={badge} />
      </span>
    );
  }
  return (
    <div
      className="w-10 h-10 rounded-card-sm bg-surface-2 border-2 overflow-hidden flex items-center justify-center text-base font-black font-display text-ink flex-shrink-0"
      style={{ borderColor: team.primary_color }}
    >
      {team.name.charAt(0)}
    </div>
  );
};

const Field: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <label className="block">
    <span className="block text-[11px] font-semibold text-muted uppercase tracking-wider mb-1.5">{label}</span>
    {children}
  </label>
);

/** Like Field, for a group holding its own controls (a <label> must not wrap other labels). */
const FieldGroup: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div>
    <span className="block text-[11px] font-semibold text-muted uppercase tracking-wider mb-1.5">{label}</span>
    {children}
  </div>
);

const ColorField: React.FC<{ label: string; value: string; onChange: (v: string) => void }> = ({ label, value, onChange }) => (
  <div>
    <span className="block text-[11px] font-semibold text-muted uppercase tracking-wider mb-1.5">{label}</span>
    <div className="flex items-center gap-3">
      <input
        type="color"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-10 h-10 rounded-card-sm cursor-pointer bg-transparent border border-line p-0.5"
      />
      <span className="text-xs font-mono text-muted uppercase">{value}</span>
    </div>
  </div>
);

export const TeamsManagementPage: React.FC = () => {
  const { success, error } = useToast();
  const { tournament: currentTournament, path } = useTournament();
  const captainLinks = useCaptainLinks();
  /** Team whose captain link dialog is open. */
  const [linkFor, setLinkFor] = useState<Team | null>(null);
  const [copying, setCopying] = useState<string | null>(null);
  const [teams, setTeams] = useState<Team[]>([]);
  const [captains, setCaptains] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);
  const reduce = useReducedMotion();

  // Modals state
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isSquadModalOpen, setIsSquadModalOpen] = useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);

  const [selectedTeam, setSelectedTeam] = useState<Team | null>(null);
  const [isImportOpen, setIsImportOpen] = useState(false);

  // Form states
  const [teamName, setTeamName] = useState('');
  const [logoUrl, setLogoUrl] = useState('');
  const [primaryColor, setPrimaryColor] = useState('#10b981');
  const [secondaryColor, setSecondaryColor] = useState('#064e3b');
  const [captainUserId, setCaptainUserId] = useState<string>('');
  /**
   * Edit dialog: the captain picked, as `player:<id>` (a squad player: Make captain), `account:<id>`
   * (a captain account with no player, kept from before migration 0020) or '' (no captain).
   */
  const [captainChoice, setCaptainChoice] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isUploadingLogo, setIsUploadingLogo] = useState(false);

  /** The edit dialog's value for the team's current captain (see captainChoice). */
  const choiceOf = (team: Team): string => {
    if (!team.captain_user_id) return '';
    const cap = captains.find((c) => c.id === team.captain_user_id);
    const playerId = cap?.player_id ?? team.members?.find((m) => m.player?.user_id === team.captain_user_id)?.player_id;
    return playerId && team.members?.some((m) => m.player_id === playerId) ? `player:${playerId}` : `account:${team.captain_user_id}`;
  };
  /**
   * Captain sign-ins the edit dialog offers besides the squad: accounts with no player that captain no
   * other team (from before migration 0020), and the team's own captain when it is not a squad player.
   */
  const captainAccountsFor = (team: Team | null): Profile[] =>
    captains.filter(
      (c) =>
        (c.id === team?.captain_user_id && choiceOf(team).startsWith('account:')) ||
        (!c.player_id && !teams.some((t) => t.captain_user_id === c.id && t.id !== team?.id) && c.id !== team?.captain_user_id),
    );

  const uploadLogo = async (file: File, onProgress: UploadProgressFn) => {
    const { tournament } = await dataService.getTournament();
    return dataService.uploadTeamLogo(file, tournament.id, onProgress);
  };

  /** Upload (resized for the big screen, transparency kept) or paste a URL. */
  const logoField = (
    <div className="space-y-2">
      <ImageUploadField
        kind="logo"
        value={logoUrl}
        onChange={setLogoUrl}
        upload={uploadLogo}
        onBusyChange={setIsUploadingLogo}
        onUploaded={summary => success('Logo Uploaded', summary ? `Ready for the big screen: ${summary}.` : 'Team logo saved.')}
        onError={message => error('Upload Failed', message)}
        previewAlt="Logo preview"
        testId="team-logo"
      />
      <input
        // Not type="url": an uploaded logo is a relative /media/... path, which the browser's URL
        // validation rejects (it blocked Save after an upload). Accept http(s) URLs or /media paths.
        type="text"
        inputMode="url"
        pattern="(https?://.+|/media/.+)"
        title="An https:// image URL, or upload a file above"
        value={logoUrl.startsWith('data:') ? '' : logoUrl}
        onChange={(e) => setLogoUrl(e.target.value)}
        placeholder="…or paste an image URL (https://…)"
        className="tf-input w-full"
        aria-label="Logo image URL"
      />
    </div>
  );

  /** quiet: refresh without the full-page loader (keeps open dialogs mounted). */
  const loadTeams = async (quiet = false) => {
    try {
      if (!quiet) setLoading(true);
      const { tournament } = await dataService.getTournament();
      const [teamsData, captainsData] = await Promise.all([
        dataService.getTeams(tournament.id),
        dataService.getCaptains(tournament.id).catch(() => [] as Profile[]),
      ]);
      setTeams(teamsData);
      setCaptains(captainsData);
    } catch (err: any) {
      error('Failed to load teams', err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadTeams();
  }, []);

  const handleOpenAdd = () => {
    setTeamName('');
    setLogoUrl('');
    setPrimaryColor('#10b981');
    setSecondaryColor('#064e3b');
    setCaptainUserId('');
    setIsAddModalOpen(true);
  };

  const handleOpenEdit = (team: Team) => {
    setSelectedTeam(team);
    setTeamName(team.name);
    setLogoUrl(team.logo_url || '');
    setPrimaryColor(team.primary_color || '#10b981');
    setSecondaryColor(team.secondary_color || '#064e3b');
    setCaptainUserId(team.captain_user_id || '');
    setCaptainChoice(choiceOf(team));
    setIsEditModalOpen(true);
  };

  const handleOpenSquad = (team: Team) => {
    setSelectedTeam(team);
    setIsSquadModalOpen(true);
  };

  const handleOpenDelete = (team: Team) => {
    setSelectedTeam(team);
    setIsDeleteModalOpen(true);
  };

  const handleCreateTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setIsSubmitting(true);
      const { tournament } = await dataService.getTournament();
      await dataService.createTeam({
        tournament_id: tournament.id,
        name: teamName,
        logo_url: logoUrl || undefined,
        primary_color: primaryColor,
        captain_user_id: captainUserId || null,
      });
      success('Team Created', `${teamName} has been registered to the tournament.`);
      setIsAddModalOpen(false);
      loadTeams();
    } catch (err: any) {
      error('Failed to create team', err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleUpdateTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTeam) return;
    try {
      setIsSubmitting(true);
      const changed = captainChoice !== choiceOf(selectedTeam);
      const [kind, chosenId] = captainChoice ? (captainChoice.split(':') as ['player' | 'account', string]) : [null, null];
      await dataService.updateTeam(selectedTeam.id, {
        name: teamName,
        logo_url: logoUrl || null,
        primary_color: primaryColor,
        secondary_color: secondaryColor,
        ...(changed && kind !== 'player' ? { captain_user_id: kind === 'account' ? chosenId : null } : {}),
      });
      // A squad player becomes captain: their sign-in account is reused or made (a captain is a player).
      if (changed && kind === 'player' && chosenId) await dataService.makeCaptain(chosenId, selectedTeam.id);
      success('Team Updated', 'Changes saved successfully.');
      setIsEditModalOpen(false);
      loadTeams();
    } catch (err: any) {
      error('Failed to update team', err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  /** One-click copy of the team captain's shared link (made on first use, then remembered). */
  const handleCopyLink = async (team: Team, captain: Profile | undefined) => {
    if (!team.captain_user_id || copying) return;
    setCopying(team.id);
    const link = captainLinks.get(team.captain_user_id);
    try {
      await copyPendingText(link.then(l => l.url));
      success('Link copied', `Send it to ${captain?.display_name ?? `${team.name}'s captain`} privately.`);
    } catch (err) {
      const made = await link.then(() => true, () => false);
      if (made) {
        // The clipboard refused (permissions, an old browser): the dialog shows the link to copy by hand.
        error('Copy failed', 'Copy the link from the dialog instead.');
        setLinkFor(team);
      } else {
        error('Could not make the captain link', (err as Error).message);
      }
    } finally {
      setCopying(null);
    }
  };

  const setCaptainPhone = (captainId: string, phone: string | null) =>
    setCaptains(cs => cs.map(c => (c.id === captainId ? { ...c, phone } : c)));

  const handleDeleteTeam = async () => {
    if (!selectedTeam) return;
    try {
      setIsSubmitting(true);
      await dataService.deleteTeam(selectedTeam.id);
      success('Team Removed', `${selectedTeam.name} was removed.`);
      setIsDeleteModalOpen(false);
      loadTeams();
    } catch (err: any) {
      error('Failed to delete team', err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="py-20 flex flex-col items-center justify-center">
        <div className="w-10 h-10 rounded-full border-2 border-line border-t-accent animate-spin mb-4" />
        <p className="text-muted font-mono text-xs uppercase tracking-widest">Loading Teams...</p>
      </div>
    );
  }

  // The captain is a player (migration 0020): the captain list carries the player's name and phone
  // (player_id set), else the account's.
  const captainOf = (team: Team) => (team.captain_user_id ? captains.find((c) => c.id === team.captain_user_id) : undefined);
  const captainName = (team: Team) => (team.captain_user_id ? captainOf(team)?.display_name || 'Assigned' : null);
  const contactOf = (team: Team): CaptainContact | null => {
    if (!team.captain_user_id) return null;
    const c = captainOf(team);
    return { id: team.captain_user_id, display_name: c?.display_name || 'Captain', phone: c?.phone ?? null };
  };
  const linkCaptain = linkFor ? contactOf(linkFor) : null;

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="tf-page-title">Tournament Teams</h1>
          <p className="text-xs sm:text-sm text-muted mt-1 max-w-2xl">
            Manage participating teams, assigned captains, token budgets, and squad lists.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => setIsImportOpen(true)}>
            <FileSpreadsheet className="w-4 h-4" />
            Import CSV
          </Button>
          <Button variant="primary" onClick={handleOpenAdd}>
            <Plus className="w-4 h-4" />
            Register Team
          </Button>
        </div>
      </div>

      <CsvImportDialog kind="teams" isOpen={isImportOpen} onClose={() => setIsImportOpen(false)} onImported={() => loadTeams(true)} />

      {CAN_SHARE_LINKS && (
        <CaptainLinkDialog
          team={linkFor}
          onClose={() => setLinkFor(null)}
          getLink={captainLinks.get}
          whatsapp={{ captain: linkCaptain, tournamentName: currentTournament.name, onPhoneSaved: setCaptainPhone }}
        />
      )}

      {/* Teams table */}
      <section className="tf-panel">
        <div className="overflow-x-auto">
          <table className="tf-table w-full text-sm">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-wider text-muted">
                <th className="px-4 py-2.5 font-semibold">Team</th>
                <th className="px-3 py-2.5 font-semibold">Captain</th>
                <th className="px-3 py-2.5 font-semibold">Kit</th>
                <th className="px-3 py-2.5 font-semibold text-right">Squad Size</th>
                <th className="px-3 py-2.5 font-semibold text-right">Tokens Left</th>
                <th className="px-4 py-2.5 font-semibold text-right">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {teams.map((team, idx) => {
                const squad = team.members || [];
                const wallet = team.wallet;
                const remainingTokens = wallet ? wallet.allocated_tokens - wallet.spent_tokens : 1000;
                const captain = captainName(team);
                const contact = contactOf(team);

                return (
                  <motion.tr
                    key={team.id}
                    className="border-t border-line"
                    initial={reduce ? false : { opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.18, delay: Math.min(idx, 12) * 0.015, ease: [0.2, 0.9, 0.1, 1] }}
                  >
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-3 min-w-0">
                        <TeamLogoCell team={team} />
                        <span className="font-display font-bold text-ink tracking-tight truncate">{team.name}</span>
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-xs">
                      {captain ? (
                        <span className="text-ink inline-flex items-center gap-1.5" data-testid="team-captain">
                          {captain}
                          {captainOf(team)?.player_id === null && (
                            <span className="text-muted" title="This captain sign-in is not linked to a player. Edit the team and pick the captain from its squad, or use Make captain on the Players page.">
                              (no player)
                            </span>
                          )}
                        </span>
                      ) : (
                        <span className="text-muted" data-testid="team-no-captain">
                          No captain yet ·{' '}
                          <Link to={path('/admin/captains')} className="underline underline-offset-2 hover:text-ink">
                            Add one on Captains
                          </Link>
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      <span className="inline-flex items-center gap-2" title={`Primary Color: ${team.primary_color}`}>
                        <span
                          className="w-4 h-4 rounded-full border border-line"
                          style={{ backgroundColor: team.primary_color }}
                        />
                        <span className="font-mono text-[11px] text-muted uppercase">{team.primary_color}</span>
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                      <span className="font-bold text-ink">{squad.length}</span>
                      <span className="text-muted text-xs"> / 10</span>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                      <span className="font-bold text-ink">{remainingTokens}</span>
                      <span className="text-muted text-xs"> TKN</span>
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="flex items-center justify-end gap-1" data-team={team.name}>
                        {CAN_SHARE_LINKS && contact && (
                          <>
                            <button
                              type="button"
                              onClick={() => setLinkFor(team)}
                              className="tf-btn tf-btn-quiet inline-flex items-center gap-1.5 px-2 py-1 text-xs cursor-pointer"
                              title={`Captain sign-in link for ${team.name}: copy it, show the QR code or send it on WhatsApp`}
                              data-testid="teams-captain-link"
                            >
                              <Link2 className="w-3.5 h-3.5" />
                              Captain link
                            </button>
                            <button
                              type="button"
                              onClick={() => handleCopyLink(team, captainOf(team))}
                              disabled={copying === team.id}
                              className="tf-btn tf-btn-quiet p-1.5 text-muted hover:text-ink cursor-pointer disabled:opacity-50"
                              title={`Copy ${contact.display_name}'s captain link`}
                              aria-label={`Copy captain link for ${team.name}`}
                              data-testid="teams-copy-link"
                            >
                              <Copy className={`w-4 h-4 ${copying === team.id ? 'animate-pulse' : ''}`} />
                            </button>
                            <CaptainWhatsAppButton
                              captain={contact}
                              getLink={captainLinks.get}
                              peek={captainLinks.peek}
                              tournamentName={currentTournament.name}
                              teamName={team.name}
                            />
                            <span className="mx-1 h-5 w-px bg-line" aria-hidden="true" />
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => handleOpenSquad(team)}
                          className="tf-btn tf-btn-quiet inline-flex items-center gap-1.5 px-2 py-1 text-xs cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          Squad ({squad.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => handleOpenEdit(team)}
                          className="tf-btn tf-btn-quiet p-1.5 text-muted hover:text-ink cursor-pointer"
                          title="Edit Team"
                          aria-label={`Edit ${team.name}`}
                        >
                          <Edit2 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleOpenDelete(team)}
                          className="tf-btn tf-btn-quiet p-1.5 text-muted hover:text-bad cursor-pointer"
                          title="Delete Team"
                          aria-label={`Delete ${team.name}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </motion.tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {teams.length === 0 && (
          <div className="py-16 text-center text-muted text-sm">No teams registered yet.</div>
        )}

        <div className="px-4 py-2 border-t border-line text-[11px] font-mono text-muted">
          {teams.length} {teams.length === 1 ? 'team' : 'teams'}
        </div>
      </section>

      {/* CREATE TEAM MODAL */}
      <Modal isOpen={isAddModalOpen} onClose={() => setIsAddModalOpen(false)} title="Register New Team">
        <form onSubmit={handleCreateTeam} className="space-y-4">
          <Field label="Team Name">
            <input
              type="text"
              required
              value={teamName}
              onChange={(e) => setTeamName(e.target.value)}
              placeholder="e.g. Neon Strikers FC"
              className="tf-input w-full"
            />
          </Field>

          <FieldGroup label="Logo (Optional)">{logoField}</FieldGroup>

          <Field label="Assign Captain (Optional)">
            <select
              value={captainUserId}
              onChange={(e) => setCaptainUserId(e.target.value)}
              className="tf-input w-full"
            >
              <option value="">— No Captain Assigned —</option>
              {captains.map((cap) => {
                const assignedTo = teams.find((t) => t.captain_user_id === cap.id);
                return (
                  <option key={cap.id} value={cap.id} disabled={Boolean(assignedTo)}>
                    {cap.display_name}{cap.email ? ` (${cap.email})` : ''}{assignedTo ? ` — ${assignedTo.name}` : ''}
                  </option>
                );
              })}
            </select>
          </Field>

          <ColorField label="Primary Kit Color" value={primaryColor} onChange={setPrimaryColor} />

          <div className="pt-2 flex justify-end gap-3">
            <Button type="button" variant="ghost" onClick={() => setIsAddModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" isLoading={isSubmitting} disabled={isUploadingLogo}>
              Create Team
            </Button>
          </div>
        </form>
      </Modal>

      {/* EDIT TEAM MODAL */}
      <Modal isOpen={isEditModalOpen} onClose={() => setIsEditModalOpen(false)} title={`Edit ${selectedTeam?.name}`}>
        <form onSubmit={handleUpdateTeam} className="space-y-4">
          <Field label="Team Name">
            <input
              type="text"
              required
              value={teamName}
              onChange={(e) => setTeamName(e.target.value)}
              className="tf-input w-full"
            />
          </Field>

          <FieldGroup label="Logo">{logoField}</FieldGroup>

          <Field label="Captain">
            <select
              value={captainChoice}
              onChange={(e) => setCaptainChoice(e.target.value)}
              className="tf-input w-full"
              data-testid="team-captain-select"
            >
              <option value="">— No Captain Assigned —</option>
              {(selectedTeam?.members ?? []).length > 0 && (
                <optgroup label="Squad">
                  {(selectedTeam?.members ?? []).map((m) => (
                    <option key={m.player_id} value={`player:${m.player_id}`}>
                      {m.player?.full_name || 'Player'}
                    </option>
                  ))}
                </optgroup>
              )}
              {captainAccountsFor(selectedTeam).length > 0 && (
                <optgroup label="Other captain sign-ins">
                  {captainAccountsFor(selectedTeam).map((cap) => (
                    <option key={cap.id} value={`account:${cap.id}`}>
                      {cap.display_name}{cap.email ? ` (${cap.email})` : ''}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
            <p className="text-xs text-muted pt-1">
              The captain is one of the team's players: they get a captain sign-in (the previous captain's is kept but captains
              nothing). Their WhatsApp number is the one on the Players page.
            </p>
          </Field>

          <ColorField label="Primary Color" value={primaryColor} onChange={setPrimaryColor} />

          <div className="pt-2 flex justify-end gap-3">
            <Button type="button" variant="ghost" onClick={() => setIsEditModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" isLoading={isSubmitting} disabled={isUploadingLogo}>
              Save Changes
            </Button>
          </div>
        </form>
      </Modal>

      {/* VIEW SQUAD MODAL */}
      <Modal
        isOpen={isSquadModalOpen}
        onClose={() => setIsSquadModalOpen(false)}
        title={`${selectedTeam?.name} Squad`}
        maxWidth="lg"
      >
        <div className="space-y-4">
          <div className="flex items-center justify-between text-xs text-muted border-b border-line pb-2">
            <span>Total Squad: {selectedTeam?.members?.length || 0} players</span>
            <span className="font-mono text-ink font-bold">
              Budget: {selectedTeam?.wallet ? selectedTeam.wallet.allocated_tokens - selectedTeam.wallet.spent_tokens : 1000} TKN
            </span>
          </div>

          {selectedTeam?.members && selectedTeam.members.length > 0 ? (
            <ul className="max-h-[60vh] overflow-y-auto divide-y divide-line border border-line rounded-card-sm">
              {selectedTeam.members.map((member) => (
                <li key={member.id} className="px-3 py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <span className="font-semibold text-sm text-ink block truncate">
                      {member.player?.full_name || 'Player'}
                    </span>
                    <span className="tf-tag">{member.assignment_type.replace('_', ' ')}</span>
                  </div>
                  {member.acquisition_price > 0 && (
                    <span className="text-xs font-mono font-bold text-ink flex-shrink-0 tabular-nums">
                      {member.acquisition_price} TKN
                    </span>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <div className="py-8 text-center text-muted text-xs">
              No players currently assigned to this squad. Fill remaining slots in the Live Auction!
            </div>
          )}
        </div>
      </Modal>

      {/* DELETE CONFIRMATION MODAL */}
      <Modal
        isOpen={isDeleteModalOpen}
        onClose={() => setIsDeleteModalOpen(false)}
        title="Confirm Team Deletion"
        maxWidth="sm"
      >
        <div className="space-y-4">
          <div className="flex items-center gap-3 p-3 rounded-card-sm bg-surface-2 border border-bad text-ink text-xs">
            <AlertTriangle className="w-5 h-5 flex-shrink-0 text-bad" />
            <span>
              Are you sure you want to remove <strong>{selectedTeam?.name}</strong>? This action cannot be undone.
            </span>
          </div>

          <div className="flex justify-end gap-3">
            <Button variant="ghost" onClick={() => setIsDeleteModalOpen(false)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={handleDeleteTeam} isLoading={isSubmitting}>
              Delete Team
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
