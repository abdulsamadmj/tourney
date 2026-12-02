import React from 'react';
import { Trophy, Gavel, Calendar, Users, Coins } from 'lucide-react';
import { useAuth } from '@/features/authentication/AuthContext';
import { RailLayout, type RailItem } from './RailLayout';

const CAPTAIN_ITEMS: RailItem[] = [
  { label: 'Overview', title: 'Captain overview', path: '/captain', icon: Trophy, end: true },
  { label: 'My squad', title: 'My squad', path: '/captain/squad', icon: Users },
  { label: 'Auction', title: 'Bidding console', path: '/captain/auction', icon: Gavel, auction: true, fill: true },
  { label: 'Wallet', title: 'Token wallet', path: '/captain/wallet', icon: Coins },
  { label: 'Matches', title: 'Team matches', path: '/captain/fixtures', icon: Calendar },
];

export const CaptainLayout: React.FC = () => {
  const { profile, captainTeam } = useAuth();
  return (
    <RailLayout
      items={CAPTAIN_ITEMS}
      area={captainTeam?.name ? `Captain · ${captainTeam.name}` : 'Captain'}
      identity={{
        name: profile?.display_name || 'Captain',
        role: captainTeam?.name ?? 'Team captain',
        team: captainTeam ?? null,
      }}
    />
  );
};
