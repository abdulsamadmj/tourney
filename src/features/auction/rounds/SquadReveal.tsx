import React from 'react';
import type { SquadRevealProps } from './contract';

/** CONTRACT STUB (WP2 replaces): squad reveal of one team (players fly into the lineup). */
export const SquadReveal: React.FC<SquadRevealProps> = ({ team, members }) => (
  <div data-squad-reveal="">
    {team.name}: {members.length}
  </div>
);
