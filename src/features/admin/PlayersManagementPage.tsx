import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { dataService } from '@/lib/supabase/dataService';
import { useToast } from '@/components/ui/Toast';
import type { Player, PlayerPosition, RegistrationStatus, Team, TeamMember } from '@/types/database.types';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { PlayerCard, PlayerPhoto } from '@/components/ui/PlayerCard';
import { PositionBadge, Tag } from '@/components/ui/Badge';
import { UserPlus, Search, Edit2, Trash2, AlertTriangle, LayoutList, LayoutGrid, Phone, Crown } from 'lucide-react';
import { formatPhone, normalizePhone } from '@/lib/phone';
import { motion, useReducedMotion } from 'motion/react';
import { FileSpreadsheet, Images } from 'lucide-react';
import { CsvImportDialog } from '@/features/admin/import/CsvImportDialog';
import { PhotoBulkUploadDialog } from '@/features/admin/import/PhotoBulkUploadDialog';
import { ImageUploadField } from '@/components/ui/ImageUploadField';
import type { UploadProgressFn } from '@/lib/media/upload';
import { PlayerLinkButton, usePlayerLinks } from '@/features/player/PlayerLinkActions';
import { useTournament } from '@/features/tournament/TournamentContext';
import { featuresOf } from '@/lib/sport/sport';
import type { BadmintonSettings } from '@/lib/sport/badminton';
import { playerEventLabel, playerEventsOf, settingsOf, type PlayerEvent } from '@/features/badminton/shared';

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

/**
 * The admin Players page. Football: the auction pool and squads (position, jersey, rating, team,
 * captain). A sport without squads or an auction (badminton, src/lib/sport/sport.ts) keeps the
 * person: name, photo, phone and sign-in link, with the events they play (their entries, made on
 * the Categories page) in place of a team.
 */
export const PlayersManagementPage: React.FC = () => {
  const { success, error } = useToast();
  const { tournament: current, path } = useTournament();
  const features = featuresOf(current);
  const [players, setPlayers] = useState<Player[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [playerTeamMap, setPlayerTeamMap] = useState<Record<string, Team>>({});
  const [memberMap, setMemberMap] = useState<Record<string, TeamMember>>({});
  /** Badminton: the categories, for the events of each player. */
  const [categorySettings, setCategorySettings] = useState<BadmintonSettings>({ categories: [], courts: [] });
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState<'table' | 'cards'>('table');
  const reduce = useReducedMotion();

  // Filters
  const [search, setSearch] = useState('');
  const [positionFilter, setPositionFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [teamFilter, setTeamFilter] = useState<string>('ALL');
  /** ALL, CAPTAINS (players who captain a team) or PLAYERS (everyone else). */
  const [roleFilter, setRoleFilter] = useState<string>('ALL');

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
  /** "Make captain": the player, and the team picked for a player on no team. */
  const [captainFor, setCaptainFor] = useState<Player | null>(null);
  const [captainTeamId, setCaptainTeamId] = useState('');

  /** quiet: refresh without the full-page loader (keeps open dialogs mounted). */
  const loadPlayers = async (quiet = false) => {
    try {
      if (!quiet) setLoading(true);
      const { tournament, settings } = await dataService.getTournament();
      setTournamentId(tournament.id);
      setMaxSquad(settings?.max_squad_size ?? 0);
      setCategorySettings(settingsOf(settings));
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
  /**
   * Squad fields (football): position, jersey and rating. Without squads (badminton) a new player is
   * pre-registered on no team with the stored defaults (ALL_ROUNDER is never shown); their entries
   * are made on the Categories page.
   */
  const squadFields = () => ({ position, player_number: jerseyValue(), rating });
  const plainPlayer = { position: 'ALL_ROUNDER' as const, player_number: null, rating: 75, registration_status: 'pre_registered' as const, team_id: null };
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
      await dataService.createPlayer(
        features.squads
          ? {
              tournament_id: tournament.id,
              full_name: fullName,
              nickname: nickname || null,
              photo_url: photoUrl || null,
              ...squadFields(),
              stats: {},
              notes: notes || null,
              phone: phoneToSave,
              ...placement(),
            }
          : { tournament_id: tournament.id, full_name: fullName, nickname: nickname || null, photo_url: photoUrl || null, stats: {}, notes: notes || null, phone: phoneToSave, ...plainPlayer },
      );
      if (features.squads) success('Player Registered', `${fullName} added to ${teamId ? teams.find(t => t.id === teamId)?.name ?? 'the team' : regStatus.replace('_', ' ')}.`);
      else success('Player Registered', `${fullName} added. Their events come from the entries on the Categories page.`);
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
      await dataService.updatePlayer(
        selectedPlayer.id,
        features.squads
          ? {
              full_name: fullName,
              nickname: nickname || null,
              photo_url: photoUrl || null,
              ...squadFields(),
              stats: {},
              notes: notes || null,
              phone: phoneToSave,
              // A player bought at auction keeps the team the sale gave them.
              ...(soldTo ? { registration_status: regStatus } : placement()),
            }
          : // No squad fields, status or team: the player stays in their entries (Categories page).
            { full_name: fullName, nickname: nickname || null, photo_url: photoUrl || null, notes: notes || null, phone: phoneToSave },
      );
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

  /** Badminton: each player's events (their entries), by player id. */
  const eventsByPlayer = useMemo(() => {
    const m = new Map<string, PlayerEvent[]>();
    if (features.categories) for (const p of players) m.set(p.id, playerEventsOf(p.id, teams, categorySettings));
    return m;
  }, [features.categories, players, teams, categorySettings]);
  const eventsOf = (p: Player) => eventsByPlayer.get(p.id) ?? [];

  const filteredPlayers = players.filter((p) => {
    const matchesSearch =
      p.full_name.toLowerCase().includes(search.toLowerCase()) ||
      (p.nickname && p.nickname.toLowerCase().includes(search.toLowerCase()));
    const matchesPos = positionFilter === 'ALL' || p.position === positionFilter;
    const matchesStatus = statusFilter === 'ALL' || p.registration_status === statusFilter;
    const assignedTeam = playerTeamMap[p.id];
    // Badminton: the filter holds a category id (UNASSIGNED = in no entry).
    const matchesTeam = features.categories
      ? teamFilter === 'ALL' || (teamFilter === 'UNASSIGNED' ? !eventsOf(p).length : eventsOf(p).some(e => e.category?.id === teamFilter))
      : teamFilter === 'ALL' ||
        (teamFilter === 'UNASSIGNED' ? !assignedTeam : assignedTeam?.id === teamFilter);
    const matchesRole = roleFilter === 'ALL' || (roleFilter === 'CAPTAINS') === !!p.is_captain;
    return matchesSearch && matchesPos && matchesStatus && matchesTeam && matchesRole;
  });

  const statusLabel = (p: Player) => p.registration_status.replace('_', ' ');

  /** The team this player captains (a captain is only a player: players.is_captain on their squad, migration 0021). */
  const captainedTeam = (p: Player) => (p.is_captain ? playerTeamMap[p.id] : undefined);
  /** "Make captain" applies to players on a squad, and to pool / pre-registered players on no team. */
  const canCaptain = (p: Player) => !captainedTeam(p) && (!!playerTeamMap[p.id] || p.registration_status !== 'withdrawn');
  const openMakeCaptain = (p: Player) => {
    setCaptainFor(p);
    setCaptainTeamId(playerTeamMap[p.id]?.id ?? '');
  };
  /** The team the open "Make captain" dialog would give the player. */
  const captainTarget = captainFor ? playerTeamMap[captainFor.id] ?? teams.find(t => t.id === captainTeamId) : undefined;
  const currentCaptainOf = (team: Team | undefined) => {
    const id = team?.captain_player_id ?? team?.members?.find(m => m.player?.is_captain)?.player_id;
    return id ? players.find(p => p.id === id) : undefined;
  };
  const handleMakeCaptain = async () => {
    if (!captainFor || !captainTarget) return;
    try {
      setIsSubmitting(true);
      await dataService.makeCaptain(captainFor.id, playerTeamMap[captainFor.id] ? null : captainTarget.id);
      success('Captain changed', `${captainFor.full_name} is the captain of ${captainTarget.name}. Send them their captain link from the Teams page.`);
      setCaptainFor(null);
      await loadPlayers(true);
    } catch (err: any) {
      error('Could not make captain', err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const captainBadge = (p: Player) => {
    const team = features.captains ? captainedTeam(p) : undefined;
    return team ? (
      <Tag tone="accent" title={`Captain of ${team.name}`} data-testid="player-captain-badge">
        <Crown className="w-3 h-3 inline -mt-0.5 mr-0.5" aria-hidden="true" />
        Captain
      </Tag>
    ) : null;
  };

  const makeCaptainButton = (p: Player) =>
    features.captains && canCaptain(p) ? (
      <button
        type="button"
        onClick={() => openMakeCaptain(p)}
        title={playerTeamMap[p.id] ? `Make ${p.full_name} captain of ${playerTeamMap[p.id].name}` : `Make ${p.full_name} a team's captain`}
        aria-label={`Make ${p.full_name} captain`}
        className="tf-btn tf-btn-quiet p-1.5 text-muted hover:text-ink cursor-pointer"
        data-testid="player-make-captain"
      >
        <Crown className="w-3.5 h-3.5" />
      </button>
    ) : null;

  /** Badminton: "Men's Singles · with Meera" per entry, each a link to the Categories page. */
  const eventLinks = (p: Player) => {
    const events = eventsOf(p);
    return events.length ? (
      <div className="flex flex-col gap-0.5 min-w-0" data-testid="player-events">
        {events.map((e) => (
          <Link key={e.team.id} to={path('/admin/categories')} className="text-xs font-semibold text-ink truncate underline-offset-2 hover:underline" title="Entries are made on the Categories page">
            {playerEventLabel(e)}
          </Link>
        ))}
      </div>
    ) : (
      <span className="text-muted text-xs">No event</span>
    );
  };

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="tf-page-title">{features.categories ? 'Players' : 'Tournament Players Roster'}</h1>
          <p className="text-xs sm:text-sm text-muted mt-1 max-w-2xl">
            {features.categories ? (
              <>
                Names, photos, phone numbers and sign-in links. Who plays which event, and with whom, is set on{' '}
                <Link to={path('/admin/categories')} className="underline underline-offset-2 text-ink">
                  Categories
                </Link>
                .
              </>
            ) : (
              'Manage auction pool contenders, pre-registered squad stars, position ratings, and stats.'
            )}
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
            {features.squads && (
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
            )}

            {features.auction && (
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
            )}

            {features.categories ? (
              <select
                value={teamFilter}
                onChange={(e) => setTeamFilter(e.target.value)}
                className="tf-input text-xs font-semibold uppercase font-display"
                style={{ width: 'auto', minWidth: 140 }}
                aria-label="Event"
                data-testid="player-event-filter"
              >
                <option value="ALL">All events</option>
                <option value="UNASSIGNED">No event</option>
                {categorySettings.categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            ) : (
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
            )}

            {features.captains && (
              <select
                value={roleFilter}
                onChange={(e) => setRoleFilter(e.target.value)}
                className="tf-input text-xs font-semibold uppercase font-display"
                style={{ width: 'auto', minWidth: 120 }}
                aria-label="Captains"
                data-testid="player-role-filter"
              >
                <option value="ALL">Everyone</option>
                <option value="CAPTAINS">Captains</option>
                <option value="PLAYERS">Not captains</option>
              </select>
            )}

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
                  {features.squads && (
                    <>
                      <th className="px-3 py-2.5 font-semibold">Pos</th>
                      <th className="px-3 py-2.5 font-semibold text-right">No.</th>
                      <th className="px-3 py-2.5 font-semibold text-right">Rating</th>
                    </>
                  )}
                  {features.auction && <th className="px-3 py-2.5 font-semibold">Pool</th>}
                  <th className="px-3 py-2.5 font-semibold">{features.categories ? 'Events' : 'Team'}</th>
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
                            <div className="font-semibold text-ink truncate flex items-center gap-1.5">
                              <span className="truncate">{player.full_name}</span>
                              {captainBadge(player)}
                            </div>
                            {player.nickname && <div className="text-[11px] text-muted truncate">&ldquo;{player.nickname}&rdquo;</div>}
                          </div>
                        </div>
                      </td>
                      {features.squads && (
                        <>
                          <td className="px-3 py-2">
                            <PositionBadge position={player.position} />
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-muted">{player.player_number ?? '-'}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums font-bold text-ink">{player.rating}</td>
                        </>
                      )}
                      {features.auction && (
                        <td className="px-3 py-2">
                          <span className="tf-tag">{statusLabel(player)}</span>
                        </td>
                      )}
                      <td className={features.categories ? 'px-3 py-2 max-w-[16rem]' : 'px-3 py-2'}>
                        {features.categories ? (
                          eventLinks(player)
                        ) : assignedTeam ? (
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
                          {makeCaptainButton(player)}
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
                  {features.squads ? (
                    <PlayerCard
                      player={player}
                      badgeLabel={assignedTeam ? assignedTeam.name : statusLabel(player)}
                    />
                  ) : (
                    // No rating plate or position: the photo, the name and the events.
                    <article className="tf-player-card" data-testid="player-plain-card">
                      <PlayerPhoto player={player} className="aspect-[4/5]" />
                      <div className="flex flex-col gap-1.5 p-3.5 pt-2.5 flex-1 min-w-0">
                        <h4 className="font-display font-extrabold uppercase text-[21px] leading-[0.95] text-ink line-clamp-2 [overflow-wrap:anywhere]">{player.full_name}</h4>
                        {player.nickname && <p className="text-xs text-muted italic truncate -mt-0.5">{player.nickname}</p>}
                        {features.categories && eventLinks(player)}
                      </div>
                    </article>
                  )}

                  <div className="mt-2 flex items-center justify-between gap-2">
                    {features.categories ? (
                      <span />
                    ) : assignedTeam ? (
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
                    {captainBadge(player)}

                    <div className="flex items-center gap-1 flex-shrink-0">
                      {makeCaptainButton(player)}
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

            {features.squads && (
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
            )}

            {features.auction && (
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
            )}

            {features.categories && isEditModalOpen && selectedPlayer && (
              <Field label="Events" className="sm:col-span-2">
                <div className="py-1">{eventLinks(selectedPlayer)}</div>
                <p className="text-xs text-muted pt-1">Entries and partners are changed on the Categories page.</p>
              </Field>
            )}

            {features.squads && (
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
            )}

            {features.squads && (
              <>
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
              </>
            )}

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
              <p className="text-xs text-muted pt-1">{features.captains ? "Optional. Only admins and the captain of the player's team see it." : 'Optional. Only admins see it.'}</p>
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

      {/* MAKE CAPTAIN MODAL */}
      <Modal isOpen={features.captains && !!captainFor} onClose={() => setCaptainFor(null)} title={captainFor ? `Make ${captainFor.full_name} captain` : 'Make captain'} maxWidth="sm">
        {captainFor && (
          <div className="space-y-4 text-sm" data-testid="make-captain-dialog">
            {playerTeamMap[captainFor.id] ? (
              <p className="text-ink">
                Captain of <strong>{playerTeamMap[captainFor.id].name}</strong>.
              </p>
            ) : (
              <Field label="Team">
                <select value={captainTeamId} onChange={(e) => setCaptainTeamId(e.target.value)} className="tf-input w-full" data-testid="make-captain-team">
                  <option value="">Select a team</option>
                  {teams.map((t) => {
                    const n = (t.members || []).length;
                    const full = maxSquad > 0 && n >= maxSquad;
                    return (
                      <option key={t.id} value={t.id} disabled={full}>
                        {t.name}{full ? ' (full)' : ''}
                      </option>
                    );
                  })}
                </select>
              </Field>
            )}
            <ul className="text-xs text-muted space-y-1 list-disc pl-4">
              {!playerTeamMap[captainFor.id] && (
                <li>
                  They join the team's squad{captainFor.registration_status === 'auction_pool' ? ' and leave the auction pool' : ''}.
                </li>
              )}
              {currentCaptainOf(captainTarget) ? (
                <li>
                  {currentCaptainOf(captainTarget)!.full_name} stops being captain: they stay on the squad, and their link signs them in as
                  a player (no bidding for the team; revoke it here if needed).
                </li>
              ) : null}
              <li>
                {captainFor.user_id
                  ? 'Their own sign-in is used: links already sent keep working and now open the captain pages.'
                  : 'A sign-in is made for them.'}{' '}
                Send their link from the Teams page; their WhatsApp number is the one on this list.
              </li>
            </ul>
            <div className="flex justify-end gap-3">
              <Button variant="ghost" onClick={() => setCaptainFor(null)}>
                Cancel
              </Button>
              <Button variant="primary" onClick={() => void handleMakeCaptain()} isLoading={isSubmitting} disabled={!captainTarget} data-testid="make-captain-confirm">
                <Crown className="w-4 h-4" />
                Make captain{captainTarget ? ` of ${captainTarget.name}` : ''}
              </Button>
            </div>
          </div>
        )}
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
              {features.captains && selectedPlayer && captainedTeam(selectedPlayer) && (
                <> They are the captain of {captainedTeam(selectedPlayer)!.name}: the team will have no captain, and their sign-in link stops working.</>
              )}
              {features.categories && selectedPlayer && eventsOf(selectedPlayer).length > 0 && (
                <> They play {eventsOf(selectedPlayer).map(e => e.category?.name ?? 'an event').join(' and ')}: their entry loses them. To change a partner, edit the entry on Categories instead.</>
              )}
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
