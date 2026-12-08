import React, { useMemo } from 'react';
import { Trophy, Gavel, Calendar, Users, Coins, IdCard } from 'lucide-react';
import { useAuth } from '@/features/authentication/AuthContext';
import { RailLayout, type RailItem } from './RailLayout';

const CAPTAIN_ITEMS: RailItem[] = [
  { label: 'Overview', title: 'Captain overview', path: '/captain', icon: Trophy, end: true },
  { label: 'My squad', title: 'My squad', path: '/captain/squad', icon: Users },
  { label: 'Auction', title: 'Bidding console', path: '/captain/auction', icon: Gavel, auction: true, fill: true },
  { label: 'Wallet', title: 'Token wallet', path: '/captain/wallet', icon: Coins },
  { label: 'Matches', title: 'Team matches', path: '/captain/fixtures', icon: Calendar },
];

/** A captain is a player (docs/design/CAPTAIN_AS_PLAYER.md): their own player page, when linked. */
const MY_CARD: RailItem = { label: 'My card', title: 'My player page', path: '/me', icon: IdCard };

export const CaptainLayout: React.FC = () => {
  const { profile, captainTeam, player } = useAuth();
  const items = useMemo(() => (player ? [...CAPTAIN_ITEMS, MY_CARD] : CAPTAIN_ITEMS), [player]);
  return (
    <RailLayout
      items={items}
      area={captainTeam?.name ? `Captain · ${captainTeam.name}` : 'Captain'}
      identity={{
        name: profile?.display_name || 'Captain',
        role: captainTeam?.name ?? 'Team captain',
        team: captainTeam ?? null,
      }}
    />
  );
};
