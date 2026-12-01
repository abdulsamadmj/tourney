import React, { useEffect, useState } from 'react';
import { dataService } from '@/lib/supabase/dataService';
import { useToast } from '@/components/ui/Toast';
import type { Team, TeamMember, Profile } from '@/types/database.types';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { PlayerCard } from '@/components/ui/PlayerCard';
import { Users, Plus, Edit2, Trash2, Shield, Eye, Coins, AlertTriangle } from 'lucide-react';

export const TeamsManagementPage: React.FC = () => {
  const { success, error } = useToast();
  const [teams, setTeams] = useState<Team[]>([]);
  const [captains, setCaptains] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);

  // Modals state
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isSquadModalOpen, setIsSquadModalOpen] = useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);

  const [selectedTeam, setSelectedTeam] = useState<Team | null>(null);

  // Form states
  const [teamName, setTeamName] = useState('');
  const [logoUrl, setLogoUrl] = useState('');
  const [primaryColor, setPrimaryColor] = useState('#10b981');
  const [secondaryColor, setSecondaryColor] = useState('#064e3b');
  const [captainUserId, setCaptainUserId] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const loadTeams = async () => {
    try {
      setLoading(true);
      const { tournament } = await dataService.getTournament();
      const [teamsData, captainsData] = await Promise.all([
        dataService.getTeams(tournament.id),
        dataService.getCaptains().catch(() => [] as Profile[]),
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
      await dataService.updateTeam(selectedTeam.id, {
        name: teamName,
        logo_url: logoUrl || null,
        primary_color: primaryColor,
        secondary_color: secondaryColor,
        captain_user_id: captainUserId || null,
      });
      success('Team Updated', 'Changes saved successfully.');
      setIsEditModalOpen(false);
      loadTeams();
    } catch (err: any) {
      error('Failed to update team', err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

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
        <div className="w-12 h-12 rounded-full border-4 border-emerald-500/20 border-t-emerald-600 animate-spin mb-4" />
        <p className="text-slate-500 font-mono text-xs uppercase tracking-widest">Loading Teams...</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black font-display text-slate-900 tracking-tight flex items-center gap-2.5">
            <Users className="w-6 h-6 text-emerald-600" />
            Tournament Teams
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 mt-1">
            Manage participating teams, assigned captains, token budgets, and squad lists.
          </p>
        </div>

        <Button variant="primary" onClick={handleOpenAdd}>
          <Plus className="w-4 h-4" />
          Register Team
        </Button>
      </div>

      {/* Teams Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {teams.map((team) => {
          const squad = team.members || [];
          const wallet = team.wallet;
          const remainingTokens = wallet ? wallet.allocated_tokens - wallet.spent_tokens : 1000;

          return (
            <div
              key={team.id}
              className="rounded-2xl bg-white border border-slate-200 hover:border-slate-300 transition-all p-5 shadow-sm flex flex-col justify-between"
            >
              <div>
                {/* Team Top Header */}
                <div className="flex items-start justify-between gap-3 mb-4">
                  <div className="flex items-center gap-3">
                    <div
                      className="w-12 h-12 rounded-xl bg-slate-100 border-2 overflow-hidden flex items-center justify-center text-lg font-black font-display text-slate-800"
                      style={{ borderColor: team.primary_color }}
                    >
                      {team.logo_url ? (
                        <img src={team.logo_url} alt={team.name} className="w-full h-full object-cover" />
                      ) : (
                        team.name.charAt(0)
                      )}
                    </div>
                    <div>
                      <h3 className="text-base font-bold text-slate-900 tracking-tight">{team.name}</h3>
                      <span className="text-[11px] text-slate-500 font-mono">
                        Captain:{' '}
                        {team.captain_user_id
                          ? captains.find((c) => c.id === team.captain_user_id)?.display_name || 'Assigned'
                          : 'Not Assigned'}
                      </span>
                    </div>
                  </div>

                  <span
                    className="w-4 h-4 rounded-full border border-slate-300 shadow-inner"
                    style={{ backgroundColor: team.primary_color }}
                    title={`Primary Color: ${team.primary_color}`}
                  />
                </div>

                {/* Team Stats & Tokens */}
                <div className="grid grid-cols-2 gap-2 py-3 px-3.5 rounded-xl bg-slate-50 border border-slate-200 mb-4">
                  <div>
                    <span className="text-[10px] text-slate-500 font-bold uppercase tracking-wider block">
                      Squad Size
                    </span>
                    <span className="text-sm font-bold font-display text-slate-900">
                      {squad.length} <span className="text-xs text-slate-500 font-normal">/ 10</span>
                    </span>
                  </div>

                  <div>
                    <span className="text-[10px] text-slate-500 font-bold uppercase tracking-wider block">
                      Tokens Left
                    </span>
                    <span className="text-sm font-bold font-mono text-emerald-600">
                      {remainingTokens} <span className="text-xs text-slate-500 font-normal">TKN</span>
                    </span>
                  </div>
                </div>
              </div>

              {/* Actions Footer */}
              <div className="pt-3 border-t border-slate-200 flex items-center justify-between gap-2">
                <Button variant="outline" size="sm" onClick={() => handleOpenSquad(team)} className="text-xs flex-1 bg-white">
                  <Eye className="w-3.5 h-3.5" />
                  Squad ({squad.length})
                </Button>

                <button
                  onClick={() => handleOpenEdit(team)}
                  className="p-2 rounded-xl text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition-colors"
                  title="Edit Team"
                >
                  <Edit2 className="w-4 h-4" />
                </button>

                <button
                  onClick={() => handleOpenDelete(team)}
                  className="p-2 rounded-xl text-slate-500 hover:text-rose-600 hover:bg-slate-100 transition-colors"
                  title="Delete Team"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* CREATE TEAM MODAL */}
      <Modal isOpen={isAddModalOpen} onClose={() => setIsAddModalOpen(false)} title="Register New Team">
        <form onSubmit={handleCreateTeam} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
              Team Name
            </label>
            <input
              type="text"
              required
              value={teamName}
              onChange={(e) => setTeamName(e.target.value)}
              placeholder="e.g. Neon Strikers FC"
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 text-sm focus:bg-white focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
              Logo Image URL (Optional)
            </label>
            <input
              type="url"
              value={logoUrl}
              onChange={(e) => setLogoUrl(e.target.value)}
              placeholder="https://..."
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 text-sm focus:bg-white focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
              Assign Captain (Optional)
            </label>
            <select
              value={captainUserId}
              onChange={(e) => setCaptainUserId(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 text-sm focus:bg-white focus:border-emerald-500 focus:outline-none"
            >
              <option value="">— No Captain Assigned —</option>
              {captains.map((cap) => {
                const assignedTo = teams.find((t) => t.captain_user_id === cap.id);
                return (
                  <option key={cap.id} value={cap.id} disabled={Boolean(assignedTo)}>
                    {cap.display_name} ({cap.email}){assignedTo ? ` — ${assignedTo.name}` : ''}
                  </option>
                );
              })}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
              Primary Kit Color
            </label>
            <div className="flex items-center gap-3">
              <input
                type="color"
                value={primaryColor}
                onChange={(e) => setPrimaryColor(e.target.value)}
                className="w-10 h-10 rounded-lg cursor-pointer bg-transparent border-0"
              />
              <span className="text-xs font-mono text-slate-600 uppercase">{primaryColor}</span>
            </div>
          </div>

          <div className="pt-2 flex justify-end gap-3">
            <Button type="button" variant="ghost" onClick={() => setIsAddModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" isLoading={isSubmitting}>
              Create Team
            </Button>
          </div>
        </form>
      </Modal>

      {/* EDIT TEAM MODAL */}
      <Modal isOpen={isEditModalOpen} onClose={() => setIsEditModalOpen(false)} title={`Edit ${selectedTeam?.name}`}>
        <form onSubmit={handleUpdateTeam} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
              Team Name
            </label>
            <input
              type="text"
              required
              value={teamName}
              onChange={(e) => setTeamName(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 text-sm focus:bg-white focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
              Logo Image URL
            </label>
            <input
              type="url"
              value={logoUrl}
              onChange={(e) => setLogoUrl(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 text-sm focus:bg-white focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
              Assigned Captain
            </label>
            <select
              value={captainUserId}
              onChange={(e) => setCaptainUserId(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 text-sm focus:bg-white focus:border-emerald-500 focus:outline-none"
            >
              <option value="">— No Captain Assigned —</option>
              {captains.map((cap) => {
                const assignedToOther = teams.find(
                  (t) => t.captain_user_id === cap.id && t.id !== selectedTeam?.id
                );
                return (
                  <option key={cap.id} value={cap.id} disabled={Boolean(assignedToOther)}>
                    {cap.display_name} ({cap.email}){assignedToOther ? ` — ${assignedToOther.name}` : ''}
                  </option>
                );
              })}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
              Primary Color
            </label>
            <div className="flex items-center gap-3">
              <input
                type="color"
                value={primaryColor}
                onChange={(e) => setPrimaryColor(e.target.value)}
                className="w-10 h-10 rounded-lg cursor-pointer bg-transparent border-0"
              />
              <span className="text-xs font-mono text-slate-600 uppercase">{primaryColor}</span>
            </div>
          </div>

          <div className="pt-2 flex justify-end gap-3">
            <Button type="button" variant="ghost" onClick={() => setIsEditModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" isLoading={isSubmitting}>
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
          <div className="flex items-center justify-between text-xs text-slate-600 border-b border-slate-200 pb-2">
            <span>Total Squad: {selectedTeam?.members?.length || 0} players</span>
            <span className="font-mono text-emerald-600 font-bold">
              Budget: {selectedTeam?.wallet ? selectedTeam.wallet.allocated_tokens - selectedTeam.wallet.spent_tokens : 1000} TKN
            </span>
          </div>

          {selectedTeam?.members && selectedTeam.members.length > 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[60vh] overflow-y-auto pr-1">
              {selectedTeam.members.map((member) => (
                <div
                  key={member.id}
                  className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <span className="font-bold text-sm text-slate-900 block truncate">
                      {member.player?.full_name || 'Player'}
                    </span>
                    <span className="text-[11px] text-slate-500 uppercase font-mono">
                      {member.assignment_type.replace('_', ' ')}
                    </span>
                  </div>
                  {member.acquisition_price > 0 && (
                    <span className="text-xs font-mono font-bold text-emerald-600 flex-shrink-0">
                      {member.acquisition_price} TKN
                    </span>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div className="py-8 text-center text-slate-500 text-xs">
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
          <div className="flex items-center gap-3 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs">
            <AlertTriangle className="w-5 h-5 flex-shrink-0 text-rose-600" />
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
