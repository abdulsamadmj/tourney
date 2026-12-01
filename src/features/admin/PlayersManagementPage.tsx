import React, { useEffect, useState } from 'react';
import { dataService } from '@/lib/supabase/dataService';
import { useToast } from '@/components/ui/Toast';
import type { Player, PlayerPosition, RegistrationStatus, Team } from '@/types/database.types';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { PlayerCard } from '@/components/ui/PlayerCard';
import { PositionBadge } from '@/components/ui/Badge';
import { UserPlus, Search, Filter, Edit2, Trash2, Sliders, AlertTriangle, Upload, X, Image as ImageIcon } from 'lucide-react';

export const PlayersManagementPage: React.FC = () => {
  const { success, error } = useToast();
  const [players, setPlayers] = useState<Player[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [playerTeamMap, setPlayerTeamMap] = useState<Record<string, Team>>({});
  const [loading, setLoading] = useState(true);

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

  // Form Fields
  const [fullName, setFullName] = useState('');
  const [nickname, setNickname] = useState('');
  const [photoUrl, setPhotoUrl] = useState('');
  const [position, setPosition] = useState<PlayerPosition>('FWD');
  const [playerNumber, setPlayerNumber] = useState<number>(10);
  const [rating, setRating] = useState<number>(80);
  const [notes, setNotes] = useState('');
  const [regStatus, setRegStatus] = useState<RegistrationStatus>('auction_pool');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);

  const loadPlayers = async () => {
    try {
      setLoading(true);
      const { tournament } = await dataService.getTournament();
      const [playersData, teamsData] = await Promise.all([
        dataService.getPlayers(tournament.id),
        dataService.getTeams(tournament.id),
      ]);
      setPlayers(playersData);
      setTeams(teamsData);

      const map: Record<string, Team> = {};
      for (const team of teamsData) {
        for (const member of team.members || []) {
          map[member.player_id] = team;
        }
      }
      setPlayerTeamMap(map);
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
    setPlayerNumber(10);
    setRating(80);
    setNotes('');
    setRegStatus('auction_pool');
    setIsAddModalOpen(true);
  };

  const handleOpenEdit = (p: Player) => {
    setSelectedPlayer(p);
    setFullName(p.full_name);
    setNickname(p.nickname || '');
    setPhotoUrl(p.photo_url || '');
    setPosition(p.position);
    setPlayerNumber(p.player_number || 10);
    setRating(p.rating || 80);
    setNotes(p.notes || '');
    setRegStatus(p.registration_status);
    setIsEditModalOpen(true);
  };

  const handleOpenDelete = (p: Player) => {
    setSelectedPlayer(p);
    setIsDeleteModalOpen(true);
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      setIsUploadingPhoto(true);
      const { tournament } = await dataService.getTournament();
      const publicUrl = await dataService.uploadPlayerPhoto(file, tournament.id);
      setPhotoUrl(publicUrl);
      success('Photo Uploaded', 'Player image saved to Supabase Storage.');
    } catch (err: any) {
      error('Upload Failed', err.message || 'Could not upload player image.');
    } finally {
      setIsUploadingPhoto(false);
      e.target.value = '';
    }
  };

  const handleCreatePlayer = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setIsSubmitting(true);
      const { tournament } = await dataService.getTournament();
      await dataService.createPlayer({
        tournament_id: tournament.id,
        full_name: fullName,
        nickname: nickname || null,
        photo_url: photoUrl || null,
        position,
        player_number: playerNumber,
        rating,
        stats: {},
        notes: notes || null,
        registration_status: regStatus,
      });
      success('Player Registered', `${fullName} added to ${regStatus.replace('_', ' ')}.`);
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
    try {
      setIsSubmitting(true);
      await dataService.updatePlayer(selectedPlayer.id, {
        full_name: fullName,
        nickname: nickname || null,
        photo_url: photoUrl || null,
        position,
        player_number: playerNumber,
        rating,
        stats: {},
        notes: notes || null,
        registration_status: regStatus,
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

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black font-display text-slate-900 tracking-tight flex items-center gap-2.5">
            <UserPlus className="w-6 h-6 text-emerald-600" />
            Tournament Players Roster
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 mt-1">
            Manage auction pool contenders, pre-registered squad stars, position ratings, and stats.
          </p>
        </div>

        <Button variant="primary" onClick={handleOpenAdd}>
          <UserPlus className="w-4 h-4" />
          Register Player
        </Button>
      </div>

      {/* Filter & Search Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm flex flex-col md:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search players by name or nickname..."
            className="w-full pl-10 pr-4 py-2 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 placeholder-slate-400 text-sm focus:bg-white focus:border-emerald-500 focus:outline-none"
          />
        </div>

        <div className="flex gap-2">
          <select
            value={positionFilter}
            onChange={(e) => setPositionFilter(e.target.value)}
            className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 text-xs font-semibold uppercase font-display focus:bg-white focus:border-emerald-500 focus:outline-none"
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
            className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 text-xs font-semibold uppercase font-display focus:bg-white focus:border-emerald-500 focus:outline-none"
          >
            <option value="ALL">All Statuses</option>
            <option value="auction_pool">Auction Pool</option>
            <option value="pre_registered">Pre-Registered</option>
          </select>

          <select
            value={teamFilter}
            onChange={(e) => setTeamFilter(e.target.value)}
            className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 text-xs font-semibold uppercase font-display focus:bg-white focus:border-emerald-500 focus:outline-none"
          >
            <option value="ALL">All Teams</option>
            <option value="UNASSIGNED">Unassigned</option>
            {teams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Players Cards Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-5">
        {filteredPlayers.map((player) => {
          const assignedTeam = playerTeamMap[player.id];
          return (
            <div key={player.id} className="relative group">
              <PlayerCard
                player={player}
                badgeLabel={assignedTeam ? assignedTeam.name : player.registration_status.replace('_', ' ')}
              />

              {/* Team badge + Action bar */}
              <div className="mt-2 flex items-center justify-between gap-2">
                {assignedTeam ? (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-bold truncate max-w-[145px]">
                    <span
                      className="w-2 h-2 rounded-full flex-shrink-0"
                      style={{ backgroundColor: assignedTeam.primary_color || '#10b981' }}
                    />
                    <span className="truncate">{assignedTeam.name}</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 text-slate-500 text-[11px] font-medium">
                    Unassigned
                  </span>
                )}

                <div className="flex items-center gap-1.5 flex-shrink-0">
                  <button
                    onClick={() => handleOpenEdit(player)}
                    className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 text-xs font-medium flex items-center gap-1 transition-colors cursor-pointer"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                    Edit
                  </button>
                  <button
                    onClick={() => handleOpenDelete(player)}
                    className="p-1 rounded-lg bg-slate-100 hover:bg-rose-50 border border-slate-200 text-slate-500 hover:text-rose-600 transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {filteredPlayers.length === 0 && !loading && (
        <div className="py-16 text-center text-slate-500 text-sm">
          No players found matching your search and filter criteria.
        </div>
      )}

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
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                Full Name
              </label>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="e.g. Marcus Vance"
                className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 text-sm focus:bg-white focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                Nickname / Moniker
              </label>
              <input
                type="text"
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
                placeholder="e.g. The Bullet"
                className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 text-sm focus:bg-white focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                Position
              </label>
              <select
                value={position}
                onChange={(e) => setPosition(e.target.value as PlayerPosition)}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 text-sm focus:bg-white focus:border-emerald-500 focus:outline-none"
              >
                <option value="GK">Goalkeeper (GK)</option>
                <option value="DEF">Defender (DEF)</option>
                <option value="MID">Midfielder (MID)</option>
                <option value="FWD">Forward (FWD)</option>
                <option value="ALL_ROUNDER">All-Rounder</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                Status Pool
              </label>
              <select
                value={regStatus}
                onChange={(e) => setRegStatus(e.target.value as RegistrationStatus)}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 text-sm focus:bg-white focus:border-emerald-500 focus:outline-none"
              >
                <option value="auction_pool">Live Auction Pool (Biddable)</option>
                <option value="pre_registered">Pre-Registered (Direct Assignment)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                Jersey Number
              </label>
              <input
                type="number"
                min="1"
                max="99"
                value={playerNumber}
                onChange={(e) => setPlayerNumber(parseInt(e.target.value) || 10)}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 text-sm focus:bg-white focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                Overall FIFA Rating (40-99)
              </label>
              <input
                type="number"
                min="40"
                max="99"
                value={rating}
                onChange={(e) => setRating(parseInt(e.target.value) || 80)}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 text-sm font-bold text-emerald-600 focus:bg-white focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                Player Photo (Supabase Storage)
              </label>
              <div className="flex items-center gap-4 p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="w-14 h-14 rounded-xl bg-white border border-slate-200 overflow-hidden flex items-center justify-center flex-shrink-0">
                  {photoUrl ? (
                    <img src={photoUrl} alt="Player preview" className="w-full h-full object-cover object-top" />
                  ) : (
                    <ImageIcon className="w-6 h-6 text-slate-300" />
                  )}
                </div>
                <div className="flex-1 flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer transition-colors">
                    <Upload className="w-3.5 h-3.5" />
                    {isUploadingPhoto ? 'Uploading...' : photoUrl ? 'Replace Photo' : 'Upload Photo'}
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={handlePhotoUpload}
                      disabled={isUploadingPhoto}
                      className="hidden"
                    />
                  </label>
                  {photoUrl && (
                    <button
                      type="button"
                      onClick={() => setPhotoUrl('')}
                      className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-100 text-slate-600 text-xs font-medium cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                      Remove
                    </button>
                  )}
                  <p className="w-full text-[11px] text-slate-500">JPG, PNG, or WebP — auto-compressed for fast loading.</p>
                </div>
              </div>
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
          <div className="flex items-center gap-3 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs">
            <AlertTriangle className="w-5 h-5 flex-shrink-0 text-rose-600" />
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
