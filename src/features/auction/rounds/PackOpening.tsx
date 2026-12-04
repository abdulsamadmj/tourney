import React from 'react';
import type { PackOpeningProps } from './contract';

/** CONTRACT STUB (WP2 replaces): PES-style pack opening for one randomiser pick. */
export const PackOpening: React.FC<PackOpeningProps> = ({ player, team }) => (
  <div data-pack-opening="">
    {player.full_name} → {team.name}
  </div>
);
