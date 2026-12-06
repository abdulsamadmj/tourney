import React, { useEffect, useState } from 'react';
import { dataService } from '@/lib/supabase/dataService';
import { useToast } from '@/components/ui/Toast';
import type { Player, PlayerPosition, RegistrationStatus, Team, TeamMember } from '@/types/database.types';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { PlayerCard } from '@/components/ui/PlayerCard';
import { PositionBadge } from '@/components/ui/Badge';
import { UserPlus, Search, Edit2, Trash2, AlertTriangle, LayoutList, LayoutGrid, Phone } from 'lucide-react';
import { formatPhone, normalizePhone } from '@/lib/phone';
import { motion, useReducedMotion } from 'motion/react';
import { FileSpreadsheet, Images } from 'lucide-react';
import { CsvImportDialog } from '@/features/admin/import/CsvImportDialog';
import { PhotoBulkUploadDialog } from '@/features/admin/import/PhotoBulkUploadDialog';
import { ImageUploadField } from '@/components/ui/ImageUploadField';
import type { UploadProgressFn } from '@/lib/media/upload';
import { PlayerLinkButton, usePlayerLinks } from '@/features/player/PlayerLinkActions';

const Field: React.FC<{ label: string; className?: string; children: React.ReactNode }> = ({
  label,
  className = '',
  children,
}) => (
  <label className={`block ${className}`}>
    <span className="block text-[11px] font-semibold text-muted uppercase tracking-wider mb-1.5">{label}</span>
    {children}
  </label>
);

export const PlayersManagementPage: React.FC = () => {
  const { success, error } = useToast();
  const [players, setPlayers] = useState<Player[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [playerTeamMap, setPlayerTeamMap] = useState<Record<string, Team>>({});
  const [memberMap, setMemberMap] = useState<Record<string, TeamMember>>({});
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState<'table' | 'cards'>('table');
  const reduce = useReducedMotion();

  // Filters
  const [search, setSearch] = useState('');
  const [positionFilter, setPositionFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [teamFilter, setTeamFilter] = useState<string>('ALL');

  // Modals
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [selectedPlayer, setSelectedPlayer] = useState<Player | null>(null);
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [isPhotosOpen, setIsPhotosOpen] = useState(false);
  const [tournamentId, setTournamentId] = useState('');
  // Player sign-in links (player module): per-row "Link" dialog to copy or revoke.
  const playerLinks = usePlayerLinks(tournamentId);

  // Form Fields
  const [fullName, setFullName] = useState('');
  const [nickname, setNickname] = useState('');
  const [photoUrl, setPhotoUrl] = useState('');
  const [position, setPosition] = useState<PlayerPosition>('FWD');
  /** Text so the field can be left empty (no number). */
  const [playerNumber, setPlayerNumber] = useState('');
  const [rating, setRating] = useState<number>(80);
  const [notes, setNotes] = useState('');
  /** As typed; normalised (+91 default) by normalizePhone on save, and again by the Worker. */
  const [phone, setPhone] = useState('');
  const [regStatus, setRegStatus] = useState<RegistrationStatus>('auction_pool');
  /** Squad ('' = no team). For an auction pool player, choosing one takes them out of the auction. */
  const [teamId, setTeamId] = useState('');
  const [maxSquad, setMaxSquad] = useState(0);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);

  /** quiet: refresh without the full-page loader (keeps open dialogs mounted). */
  const loadPlayers = async (quiet = false) => {
    try {
      if (!quiet) setLoading(true);
      const { tournament, settings } = await dataService.getTournament();
      setTournamentId(tournament.id);
      setMaxSquad(settings?.max_squad_size ?? 0);
      const [playersData, teamsData] = await Promise.all([
        dataService.getPlayers(tournament.id),
        dataService.getTeams(tournament.id),
      ]);
      setPlayers(playersData);
      setTeams(teamsData);

      const map: Record<string, Team> = {};
      const members: Record<string, TeamMember> = {};
      for (const team of teamsData) {
        for (const member of team.members || []) {
          map[member.player_id] = team;
          members[member.player_id] = member;
        }
      }
      setPlayerTeamMap(map);
      setMemberMap(members);
    } catch (err: any) {
      error('Failed to load players', err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadPlayers();
  }, []);

  const handleOpenAdd = () => {
    setFullName('');
    setNickname('');
    setPhotoUrl('');
    setPosition('FWD');
    setPlayerNumber('');
    setRating(80);
    setNotes('');
    setPhone('');
    setRegStatus('auction_pool');
    setTeamId('');
    setIsAddModalOpen(true);
  };

  const handleOpenEdit = (p: Player) => {
    setSelectedPlayer(p);
    setFullName(p.full_name);
    setNickname(p.nickname || '');
    setPhotoUrl(p.photo_url || '');
    setPosition(p.position);
    setPlayerNumber(p.player_number == null ? '' : String(p.player_number));
    setRating(p.rating || 80);
    setNotes(p.notes || '');
    setPhone(formatPhone(p.phone));
    setRegStatus(p.registration_status);
    setTeamId(playerTeamMap[p.id]?.id ?? '');
    setIsEditModalOpen(true);
  };

  const jerseyValue = () => (playerNumber.trim() === '' ? null : Number(playerNumber));
  /** The phone to save (null = none), or undefined after telling the admin it is not a number. */
  const phoneValue = (): string | null | undefined => {
    const r = normalizePhone(phone);
    if (r.ok) return r.value;
    error('Check the phone number', `Phone ${r.error}.`);
    return undefined;
  };
  /**
   * Status and team to save: an auction pool player given a team is assigned to it directly (taken
   * out of the auction, pre-registered), the same as the console's Assign to team, free.
   */
  const placement = (): { registration_status: RegistrationStatus; team_id: string | null } =>
    teamId && regStatus !== 'withdrawn'
      ? { registration_status: 'pre_registered', team_id: teamId }
      : { registration_status: regStatus, team_id: null };
  /** The team that bought the player being edited at auction, if any. */
  const soldTo =
    isEditModalOpen && selectedPlayer && memberMap[selectedPlayer.id]?.assignment_type === 'auction_acquired'
      ? playerTeamMap[selectedPlayer.id]
      : undefined;

  /** Undo the auction sale of the player being edited (two clicks: Undo sale, then Confirm). */
  const [confirmUndo, setConfirmUndo] = useState(false);
  const [undoing, setUndoing] = useState(false);
  useEffect(() => setConfirmUndo(false), [selectedPlayer?.id, isEditModalOpen]);
  const handleUndoSale = async () => {
    if (!selectedPlayer || !soldTo) return;
    try {
      setUndoing(true);
      const { refunded } = await dataService.undoSale(tournamentId, selectedPlayer.id);
      success('Sale undone', `${selectedPlayer.full_name} left ${soldTo.name}${refunded > 0 ? ` and ${refunded} TKN went back to their purse` : ''}. They are unsold in the auction now.`);
      setConfirmUndo(false);
      setTeamId('');
      await loadPlayers(true);
    } catch (err: any) {
      error('Could not undo the sale', err.message);
    } finally {
      setUndoing(false);
    }
  };

  const handleOpenDelete = (p: Player) => {
    setSelectedPlayer(p);
    setIsDeleteModalOpen(true);
  };

  const uploadPhoto = async (file: File, onProgress: UploadProgressFn) => {
    const { tournament } = await dataService.getTournament();
    return dataService.uploadPlayerPhoto(file, tournament.id, onProgress);
  };

  const handleCreatePlayer = async (e: React.FormEvent) => {
    e.preventDefault();
    const phoneToSave = phoneValue();
    if (phoneToSave === undefined) return;
    try {
      setIsSubmitting(true);
      const { tournament } = await dataService.getTournament();
      await dataService.createPlayer({
        tournament_id: tournament.id,
        full_name: fullName,
        nickname: nickname || null,
        photo_url: photoUrl || null,
        position,
        player_number: jerseyValue(),
        rating,
        stats: {},
        notes: notes || null,
        phone: phoneToSave,
        ...placement(),
      });
      success('Player Registered', `${fullName} added to ${teamId ? teams.find(t => t.id === teamId)?.name ?? 'the team' : regStatus.replace('_', ' ')}.`);
      setIsAddModalOpen(false);
      loadPlayers();
    } catch (err: any) {
      error('Failed to create player', err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleUpdatePlayer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPlayer) return;
    const phoneToSave = phoneValue();
    if (phoneToSave === undefined) return;
    try {
      setIsSubmitting(true);
      await dataService.updatePlayer(selectedPlayer.id, {
        full_name: fullName,
        nickname: nickname || null,
        photo_url: photoUrl || null,
        position,
        player_number: jerseyValue(),
        rating,
        stats: {},
        notes: notes || null,
        phone: phoneToSave,
        // A player bought at auction keeps the team the sale gave them.
        ...(soldTo ? { registration_status: regStatus } : placement()),
      });
      success('Player Updated', 'Profile updated successfully.');
      setIsEditModalOpen(false);
      loadPlayers();
    } catch (err: any) {
      error('Failed to update player', err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeletePlayer = async () => {
    if (!selectedPlayer) return;
    try {
      setIsSubmitting(true);
      await dataService.deletePlayer(selectedPlayer.id);
      success('Player Removed', `${selectedPlayer.full_name} was deleted.`);
      setIsDeleteModalOpen(false);
      loadPlayers();
    } catch (err: any) {
      error('Failed to delete player', err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const filteredPlayers = players.filter((p) => {
    const matchesSearch =
      p.full_name.toLowerCase().includes(search.toLowerCase()) ||
      (p.nickname && p.nickname.toLowerCase().includes(search.toLowerCase()));
    const matchesPos = positionFilter === 'ALL' || p.position === positionFilter;
    const matchesStatus = statusFilter === 'ALL' || p.registration_status === statusFilter;
    const assignedTeam = playerTeamMap[p.id];
    const matchesTeam =
      teamFilter === 'ALL' ||
      (teamFilter === 'UNASSIGNED' ? !assignedTeam : assignedTeam?.id === teamFilter);
    return matchesSearch && matchesPos && matchesStatus && matchesTeam;
  });

  const statusLabel = (p: Player) => p.registration_status.replace('_', ' ');

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="tf-page-title">Tournament Players Roster</h1>
          <p className="text-xs sm:text-sm text-muted mt-1 max-w-2xl">
            Manage auction pool contenders, pre-registered squad stars, position ratings, and stats.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => setIsImportOpen(true)}>
            <FileSpreadsheet className="w-4 h-4" />
            Import CSV
          </Button>
          <Button variant="secondary" onClick={() => setIsPhotosOpen(true)} disabled={!players.length}>
            <Images className="w-4 h-4" />
            Upload photos
          </Button>
          <Button variant="primary" onClick={handleOpenAdd}>
            <UserPlus className="w-4 h-4" />
            Register Player
          </Button>
        </div>
      </div>

      <CsvImportDialog kind="players" isOpen={isImportOpen} onClose={() => setIsImportOpen(false)} onImported={() => loadPlayers(true)} />
      <PhotoBulkUploadDialog
        isOpen={isPhotosOpen}
        onClose={() => setIsPhotosOpen(false)}
        players={players}
        tournamentId={tournamentId}
        onUploaded={() => loadPlayers(true)}
      />

      <section className="tf-panel">
        {/* Filter & Search Bar */}
        <div className="tf-panel-head flex flex-col lg:flex-row lg:items-center gap-3">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search players by name or nickname..."
              className="tf-input w-full"
              style={{ paddingLeft: 36 }}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={positionFilter}
              onChange={(e) => setPositionFilter(e.target.value)}
              className="tf-input text-xs font-semibold uppercase font-display"
              style={{ width: 'auto', minWidth: 140 }}
            >
              <option value="ALL">All Positions</option>
              <option value="GK">Goalkeepers (GK)</option>
              <option value="DEF">Defenders (DEF)</option>
              <option value="MID">Midfielders (MID)</option>
              <option value="FWD">Forwards (FWD)</option>
              <option value="ALL_ROUNDER">All-Rounders</option>
            </select>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="tf-input text-xs font-semibold uppercase font-display"
              style={{ width: 'auto', minWidth: 140 }}
            >
              <option value="ALL">All Statuses</option>
              <option value="auction_pool">Auction Pool</option>
              <option value="pre_registered">Pre-Registered</option>
            </select>

            <select
              value={teamFilter}
              onChange={(e) => setTeamFilter(e.target.value)}
              className="tf-input text-xs font-semibold uppercase font-display"
              style={{ width: 'auto', minWidth: 140 }}
            >
              <option value="ALL">All Teams</option>
              <option value="UNASSIGNED">Unassigned</option>
              {teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>

            <div className="flex items-center rounded-card-sm border border-line overflow-hidden" role="group" aria-label="View">
              {([
                ['table', LayoutList, 'Table view'],
                ['cards', LayoutGrid, 'Card view'],
              ] as const).map(([key, Icon, label]) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={view === key}
                  title={label}
                  onClick={() => setView(key)}
                  className={`p-2 cursor-pointer transition-colors ${
                    view === key ? 'bg-surface-2 text-ink' : 'text-muted hover:text-ink'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                </button>
              ))}
            </div>
          </div>
        </div>

        {view === 'table' ? (
          <div className="overflow-x-auto">
            <table className="tf-table w-full text-sm">
              <thead>
                <tr className="text-left text-[11px] uppercase tracking-wider text-muted">
                  <th className="px-4 py-2.5 font-semibold">Player</th>
                  <th className="px-3 py-2.5 font-semibold">Pos</th>
                  <th className="px-3 py-2.5 font-semibold text-right">No.</th>
                  <th className="px-3 py-2.5 font-semibold text-right">Rating</th>
                  <th className="px-3 py-2.5 font-semibold">Pool</th>
                  <th className="px-3 py-2.5 font-semibold">Team</th>
                  <th className="px-3 py-2.5 font-semibold">Phone</th>
                  <th className="px-4 py-2.5 font-semibold text-right">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {filteredPlayers.map((player, idx) => {
                  const assignedTeam = playerTeamMap[player.id];
                  return (
                    <motion.tr
                      key={player.id}
                      className="border-t border-line"
                      initial={reduce ? false : { opacity: 0, y: 4 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.18, delay: Math.min(idx, 12) * 0.012, ease: [0.2, 0.9, 0.1, 1] }}
                    >
                      <td className="px-4 py-2">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-9 h-9 rounded-card-sm bg-surface-2 border border-line overflow-hidden flex items-center justify-center flex-shrink-0 font-display font-bold text-muted">
                            {player.photo_url ? (
                              <img src={player.photo_url} alt={player.full_name} className="w-full h-full object-cover object-top" />
                            ) : (
                              player.full_name.charAt(0)
                            )}
                          </div>
                          <div className="min-w-0">
                            <div className="font-semibold text-ink truncate">{player.full_name}</div>
                            {player.nickname && <div className="text-[11px] text-muted truncate">&ldquo;{player.nickname}&rdquo;</div>}
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-2">
                        <PositionBadge position={player.position} />
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-muted">{player.player_number ?? '-'}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums font-bold text-ink">{player.rating}</td>
                      <td className="px-3 py-2">
                        <span className="tf-tag">{statusLabel(player)}</span>
                      </td>
                      <td className="px-3 py-2">
                        {assignedTeam ? (
                          <span className="inline-flex items-center gap-2 text-ink text-xs font-semibold min-w-0">
                            <span
                              className="w-2.5 h-2.5 rounded-full flex-shrink-0"
                              style={{ backgroundColor: assignedTeam.primary_color || '#10b981' }}
                            />
                            <span className="truncate">{assignedTeam.name}</span>
                          </span>
                        ) : (
                          <span className="text-muted text-xs">Unassigned</span>
                        )}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap" data-testid="player-phone-cell">
                        {player.phone ? (
                          <span className="inline-flex items-center gap-1.5 font-mono text-xs tabular-nums text-ink">
                            <Phone className="w-3 h-3 text-muted" aria-hidden="true" />
                            {formatPhone(player.phone)}
                          </span>
                        ) : (
                          <span className="text-muted text-xs">-</span>
                        )}
                      </td>
                      <td className="px-4 py-2">
                        <div className="flex items-center justify-end gap-1">
                          <PlayerLinkButton player={player} team={assignedTeam} links={playerLinks} />
                          <button
                            type="button"
                            onClick={() => handleOpenEdit(player)}
                            className="tf-btn tf-btn-quiet inline-flex items-center gap-1 px-2 py-1 text-xs cursor-pointer"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => handleOpenDelete(player)}
                            title="Delete player"
                            aria-label={`Delete ${player.full_name}`}
                            className="tf-btn tf-btn-quiet p-1.5 text-muted hover:text-bad cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </motion.tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="p-4 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-4">
            {filteredPlayers.map((player) => {
              const assignedTeam = playerTeamMap[player.id];
              return (
                <div key={player.id} className="relative group">
                  <PlayerCard
                    player={player}
                    badgeLabel={assignedTeam ? assignedTeam.name : statusLabel(player)}
                  />

                  <div className="mt-2 flex items-center justify-between gap-2">
                    {assignedTeam ? (
                      <span className="inline-flex items-center gap-1.5 text-ink text-[11px] font-semibold truncate max-w-[145px]">
                        <span
                          className="w-2 h-2 rounded-full flex-shrink-0"
                          style={{ backgroundColor: assignedTeam.primary_color || '#10b981' }}
                        />
                        <span className="truncate">{assignedTeam.name}</span>
                      </span>
                    ) : (
                      <span className="text-muted text-[11px]">Unassigned</span>
                    )}

                    <div className="flex items-center gap-1 flex-shrink-0">
                      <PlayerLinkButton player={player} team={assignedTeam} links={playerLinks} compact />
                      <button
                        type="button"
                        onClick={() => handleOpenEdit(player)}
                        className="tf-btn tf-btn-quiet inline-flex items-center gap-1 px-2 py-1 text-xs cursor-pointer"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenDelete(player)}
                        title="Delete player"
                        aria-label={`Delete ${player.full_name}`}
                        className="tf-btn tf-btn-quiet p-1.5 text-muted hover:text-bad cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {filteredPlayers.length === 0 && !loading && (
          <div className="py-16 text-center text-muted text-sm">
            No players found matching your search and filter criteria.
          </div>
        )}

        <div className="px-4 py-2 border-t border-line text-[11px] font-mono text-muted">
          {filteredPlayers.length} of {players.length} players
        </div>
      </section>

      {/* ADD/EDIT PLAYER MODAL */}
      <Modal
        isOpen={isAddModalOpen || isEditModalOpen}
        onClose={() => {
          setIsAddModalOpen(false);
          setIsEditModalOpen(false);
        }}
        title={isAddModalOpen ? 'Register New Player' : `Edit ${selectedPlayer?.full_name}`}
        maxWidth="lg"
      >
        <form onSubmit={isAddModalOpen ? handleCreatePlayer : handleUpdatePlayer} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-3.5">
            <Field label="Full Name">
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="e.g. Marcus Vance"
                className="tf-input w-full"
              />
            </Field>

            <Field label="Nickname / Moniker">
              <input
                type="text"
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
                placeholder="e.g. The Bullet"
                className="tf-input w-full"
              />
            </Field>

            <Field label="Position">
              <select
                value={position}
                onChange={(e) => setPosition(e.target.value as PlayerPosition)}
                className="tf-input w-full"
              >
                <option value="GK">Goalkeeper (GK)</option>
                <option value="DEF">Defender (DEF)</option>
                <option value="MID">Midfielder (MID)</option>
                <option value="FWD">Forward (FWD)</option>
                <option value="ALL_ROUNDER">All-Rounder</option>
              </select>
            </Field>

            <Field label="Status Pool">
              <select
                value={regStatus}
                onChange={(e) => setRegStatus(e.target.value as RegistrationStatus)}
                className="tf-input w-full"
                disabled={!!soldTo}
              >
                <option value="auction_pool">Live Auction Pool (Biddable)</option>
                <option value="pre_registered">Pre-Registered (Direct Assignment)</option>
              </select>
            </Field>

            <Field label="Team" className="sm:col-span-2">
              {soldTo ? (
                <div className="flex flex-wrap items-center gap-2" data-testid="player-team-sold">
                  <p className="tf-input min-w-0 flex-1 text-muted">
                    {soldTo.name} (bought at auction{memberMap[selectedPlayer?.id ?? '']?.acquisition_price ? ` for ${memberMap[selectedPlayer?.id ?? ''].acquisition_price} TKN` : ''})
                  </p>
                  {confirmUndo ? (
                    <>
                      <Button type="button" variant="ghost" onClick={() => setConfirmUndo(false)} disabled={undoing}>
                        Cancel
                      </Button>
                      <Button type="button" variant="danger" onClick={() => void handleUndoSale()} isLoading={undoing} data-testid="player-undo-sale-confirm">
                        Confirm: refund and make unsold
                      </Button>
                    </>
                  ) : (
                    <Button type="button" variant="ghost" onClick={() => setConfirmUndo(true)} data-testid="player-undo-sale" title="Take the player off the team, refund the price, and make them unsold in the auction">
                      Undo sale
                    </Button>
                  )}
                </div>
              ) : regStatus !== 'withdrawn' ? (
                <>
                  <select value={teamId} onChange={(e) => setTeamId(e.target.value)} className="tf-input w-full" data-testid="player-team">
                    <option value="">{regStatus === 'auction_pool' ? 'No team (stays in the auction)' : 'No team yet'}</option>
                    {teams.map((t) => {
                      const n = (t.members || []).length;
                      const current = t.id === (selectedPlayer && isEditModalOpen ? playerTeamMap[selectedPlayer.id]?.id : undefined);
                      const full = !current && maxSquad > 0 && n >= maxSquad;
                      return (
                        <option key={t.id} value={t.id} disabled={full}>
                          {t.name} ({maxSquad > 0 ? `${n}/${maxSquad}` : `${n} players`}{full ? ', full' : ''})
                        </option>
                      );
                    })}
                  </select>
                  {regStatus === 'auction_pool' && teamId && (
                    <p className="text-xs text-muted pt-1" data-testid="player-team-note">Takes the player out of the auction</p>
                  )}
                  {isEditModalOpen && selectedPlayer && (memberMap[selectedPlayer.id]?.acquisition_price ?? 0) > 0 && (
                    <p className="text-xs text-muted pt-1">
                      Placed for {memberMap[selectedPlayer.id].acquisition_price} TKN: No team refunds it; another team pays it instead.
                    </p>
                  )}
                </>
              ) : (
                <p className="text-xs text-muted py-2">Withdrawn players are not on a team.</p>
              )}
            </Field>

            <Field label="Jersey Number">
              <input
                type="number"
                min="0"
                max="999"
                step="1"
                value={playerNumber}
                onChange={(e) => setPlayerNumber(e.target.value)}
                placeholder="None"
                className="tf-input w-full font-mono tabular-nums"
                data-testid="player-jersey"
              />
            </Field>

            <Field label="Overall FIFA Rating (40-99)">
              <input
                type="number"
                min="40"
                max="99"
                value={rating}
                onChange={(e) => setRating(parseInt(e.target.value) || 80)}
                className="tf-input w-full font-mono tabular-nums font-bold"
              />
            </Field>

            <Field label="Phone (WhatsApp)" className="sm:col-span-2">
              <input
                type="tel"
                inputMode="tel"
                autoComplete="off"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+91 98765 43210"
                className="tf-input w-full font-mono tabular-nums"
                data-testid="player-phone"
              />
              <p className="text-xs text-muted pt-1">Optional. Only admins and the captain of the player's team see it.</p>
            </Field>

            <div className="sm:col-span-2">
              <span className="block text-[11px] font-semibold text-muted uppercase tracking-wider mb-1.5">
                Player Photo
              </span>
              <ImageUploadField
                kind="photo"
                value={photoUrl}
                onChange={setPhotoUrl}
                upload={uploadPhoto}
                onBusyChange={setIsUploadingPhoto}
                onUploaded={summary => success('Photo Uploaded', summary ? `Ready for the big screen: ${summary}.` : 'Player photo saved.')}
                onError={message => error('Upload Failed', message)}
                previewAlt="Player preview"
                testId="player-photo"
              />
            </div>
          </div>

          <div className="pt-2 flex justify-end gap-3">
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setIsAddModalOpen(false);
                setIsEditModalOpen(false);
              }}
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary" isLoading={isSubmitting} disabled={isUploadingPhoto}>
              {isAddModalOpen ? 'Create Player' : 'Save Changes'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* DELETE MODAL */}
      <Modal
        isOpen={isDeleteModalOpen}
        onClose={() => setIsDeleteModalOpen(false)}
        title="Confirm Player Deletion"
        maxWidth="sm"
      >
        <div className="space-y-4">
          <div className="flex items-center gap-3 p-3 rounded-card-sm bg-surface-2 border border-bad text-ink text-xs">
            <AlertTriangle className="w-5 h-5 flex-shrink-0 text-bad" />
            <span>
              Are you sure you want to remove <strong>{selectedPlayer?.full_name}</strong>?
            </span>
          </div>

          <div className="flex justify-end gap-3">
            <Button variant="ghost" onClick={() => setIsDeleteModalOpen(false)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={handleDeletePlayer} isLoading={isSubmitting}>
              Delete Player
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
