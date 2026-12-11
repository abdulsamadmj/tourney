/**
 * Admin -> Fixtures of a badminton tournament: every drawn match by time (category chips), each with
 * a control to move it (start time and court), and Export images (the matches to play as Instagram
 * posts, like football's). Draws are made on the Categories page.
 */
import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Pencil } from 'lucide-react';
import { PageLoader } from '@/components/ui/Loader';
import { useTournament } from '@/features/tournament/TournamentContext';
import type { FormatMatch } from '@/features/tournament/bracket/labels';
import type { Match } from '@/types/database.types';
import { EditKickoffDialog } from '@/features/fixtures/AdminFixturesPage';
import { FixturesExport } from '@/features/fixtures/FixturesExport';
import { paginate } from '@/features/fixtures/exportImages';
import { BadmintonFixtureList } from './BadmintonFixtures';
import { badmintonExportRows, badmintonExportSections } from './fixtureImages';
import { settingsOf, useBadmintonData, useRoundLabels } from './shared';

export const BadmintonAdminFixturesPage: React.FC = () => {
  const { tournament, settings, path } = useTournament();
  const b = settingsOf(settings);
  const courts = b.courts;
  const data = useBadmintonData(tournament.id);
  const labelOf = useRoundLabels(data.matches);
  const [editing, setEditing] = useState<Match | null>(null);
  if (data.loading) return <PageLoader label="Loading fixtures" />;
  return (
    <div className="space-y-6" data-testid="badminton-admin-fixtures">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="tf-page-title font-display text-ink text-2xl font-bold tracking-tight">Fixtures</h1>
          <p className="text-xs sm:text-sm text-muted mt-1">
            {courts.length} {courts.length === 1 ? 'court' : 'courts'} ({courts.join(', ')}). Rounds are drawn on the{' '}
            <Link to={path('/admin/categories')} className="text-ink underline underline-offset-4">
              Categories
            </Link>{' '}
            page; move a match here.
          </p>
        </div>
        <FixturesExport
          matches={data.matches as FormatMatch[]}
          teams={data.teams}
          tournament={tournament}
          offset={-new Date().getTimezoneOffset()}
          pages={() => paginate(badmintonExportSections(data.matches, b, labelOf))}
          rows={badmintonExportRows(data.teamById)}
        />
      </div>
      <BadmintonFixtureList
        data={data}
        aside={m =>
          m.status === 'completed' ? null : (
            <button
              type="button"
              className="tf-btn tf-btn-quiet tf-btn-sm !h-9 !px-2"
              onClick={() => setEditing(m)}
              aria-label={`Edit the time and court of ${m.code ?? `match ${m.match_number}`}`}
              title="Edit time and court"
              data-testid="edit-kickoff"
            >
              <Pencil className="h-4 w-4" />
            </button>
          )
        }
      />
      <EditKickoffDialog
        match={editing as FormatMatch | null}
        pitches={courts}
        words={{ time: 'Start', venue: 'Court' }}
        onClose={() => setEditing(null)}
        onSaved={() => void data.reload()}
      />
    </div>
  );
};
