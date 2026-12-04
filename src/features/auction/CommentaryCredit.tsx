import React, { useEffect } from 'react';
import { useOptionalTournament } from '@/features/tournament/TournamentContext';
import { announcerEngine, useAnnouncerState } from '@/lib/announcer';

/** While Malayalam is wanted, re-read the manifest this often (the owner may switch it on or off). */
const RECHECK_MS = 60_000;

/**
 * Malayalam commentary on the public auction screen (docs/design/MALAYALAM_COMMENTARY.md):
 * tells the narrator engine which tournament's clip library to use, and shows the voice credit
 * (manifest.credit) small and out of the way while the Malayalam commentary is active. Renders
 * nothing otherwise (English narrator, no manifest, switched off).
 */
export const CommentaryCredit: React.FC = () => {
  const tournamentId = useOptionalTournament()?.tournament.id ?? null;
  const { commentary } = useAnnouncerState();
  const wantsMl = commentary.lang === 'ml';

  useEffect(() => {
    const e = announcerEngine();
    e.setCommentaryTournament(tournamentId);
    return () => e.setCommentaryTournament(null);
  }, [tournamentId]);

  useEffect(() => {
    if (!wantsMl || !tournamentId) return;
    const t = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') void announcerEngine().reloadCommentary();
    }, RECHECK_MS);
    return () => window.clearInterval(t);
  }, [wantsMl, tournamentId]);

  if (!commentary.active || !commentary.credit) return null;
  return (
    <p
      className="absolute bottom-2 right-3 z-[70] max-w-[60vw] truncate pointer-events-none select-none text-[10px] sm:text-[11px] font-mono tracking-wide text-muted opacity-70"
      data-commentary-credit=""
      lang="en"
    >
      {commentary.credit}
    </p>
  );
};

export default CommentaryCredit;
