import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/Toast';
import { useAuth } from '@/features/authentication/AuthContext';
import { errorMessage } from '@/features/authentication/AuthParts';
import { dataService } from '@/lib/supabase/dataService';
import { copyName } from '@/lib/tournament/duplicate';
import { tPath } from '@/lib/tournament/paths';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  tournament: { id: string; name: string };
}

/**
 * "Duplicate tournament" confirmation (dashboard card and Settings, owner only): the copy's name
 * and the "Reset player pool" choice. On success the session is refreshed (the copy is a new
 * membership) and the organiser lands on the copy's admin home. Errors (cap reached, link taken)
 * are toasts. What is copied: worker/routes/duplicate.ts.
 */
export const DuplicateTournamentDialog: React.FC<Props> = ({ isOpen, onClose, tournament }) => {
  const navigate = useNavigate();
  const { refresh } = useAuth();
  const toast = useToast();
  const [name, setName] = useState(() => copyName(tournament.name));
  const [resetPool, setResetPool] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setName(copyName(tournament.name));
    setResetPool(false);
  }, [isOpen, tournament.name]);

  const submit = async () => {
    const trimmed = name.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    try {
      const { tournament: copy } = await dataService.duplicateTournament(tournament.id, { name: trimmed, reset_pool: resetPool });
      toast.success('Tournament duplicated', resetPool ? `${copy.name} is ready, with the base squads only.` : `${copy.name} is an exact copy.`);
      onClose();
      await refresh();
      navigate(tPath(copy.slug, '/admin'));
    } catch (err) {
      toast.error('Could not duplicate the tournament', errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => !busy && onClose()}
      title="Duplicate tournament"
      description={`Copies ${tournament.name}: settings, teams, players, squads, the auction list and fixtures. The copy's auction starts fresh.`}
    >
      <form
        className="space-y-4"
        data-testid="duplicate-modal"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label className="block">
          <span className="block text-[11px] font-semibold text-muted uppercase tracking-wider mb-1.5">Name of the copy</span>
          <input
            data-testid="duplicate-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={120}
            autoComplete="off"
            className="tf-input w-full"
          />
        </label>
        <label className="flex items-start gap-3 cursor-pointer">
          <input
            type="checkbox"
            data-testid="duplicate-reset-pool"
            checked={resetPool}
            onChange={(e) => setResetPool(e.target.checked)}
            className="mt-1 w-4 h-4 accent-[var(--accent)]"
          />
          <span>
            <span className="block text-sm font-semibold text-ink">Reset player pool</span>
            <span className="block text-xs text-muted mt-0.5">
              Keep only the registered base squads; every other player goes back to the auction pool, purses reset.
            </span>
          </span>
        </label>
        <p className="text-xs text-muted">
          Captains get new invite links in the copy (Captains page). Co-admins are copied too.
        </p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" size="sm" isLoading={busy} disabled={!name.trim()} data-testid="duplicate-submit">
            Duplicate
          </Button>
        </div>
      </form>
    </Modal>
  );
};

export default DuplicateTournamentDialog;
