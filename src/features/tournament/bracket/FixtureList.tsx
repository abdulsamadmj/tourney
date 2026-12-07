import React from 'react';
import { Scoreboard } from '@/components/ui/Scoreboard';
import { fixtureSections, groupNameOf } from './fixtures';
import type { FormatMatch } from './labels';

/**
 * Fixtures by stage / round (with the date when they span several days): a heading per section, each match as the broadcast scorebug (match
 * code, placeholders such as "Winner Group A" until the teams are known, kick-off and pitch, pens).
 * `aside` renders an extra control next to a match (admin: edit kick-off).
 */
export const FixtureList: React.FC<{
  matches: FormatMatch[];
  groups?: { id: string; name: string }[];
  league?: boolean;
  aside?: (m: FormatMatch) => React.ReactNode;
  empty?: React.ReactNode;
}> = ({ matches, groups = [], league = false, aside, empty }) => {
  const sections = fixtureSections(matches, league);
  if (!sections.length) return <div className="tf-panel py-16 text-center text-sm text-muted">{empty ?? 'No matches yet.'}</div>;
  return (
    <div className="flex flex-col gap-8" data-testid="fixture-list">
      {sections.map(sec => (
        <section key={sec.key} className="flex flex-col gap-3" aria-label={sec.title}>
          <h2 className="tf-label text-ink flex items-center gap-3">
            {sec.title}
            <span className="h-px flex-1 bg-line" aria-hidden />
            <span className="tabular-nums">{sec.matches.length}</span>
          </h2>
          <div className="flex flex-col gap-3">
            {sec.matches.map(m => {
              const extra = aside?.(m);
              const board = <Scoreboard match={m} meta={m.stage === 'group' && !league ? groupNameOf(m, groups) : null} />;
              return extra ? (
                <div key={m.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2" data-testid="fixture-row">
                  {board}
                  {extra}
                </div>
              ) : (
                <div key={m.id} data-testid="fixture-row">
                  {board}
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
};
