import React from 'react';
import { LayoutDashboard, Settings, Users, UserPlus, Gavel, Calendar, PlaySquare, BarChart3, Shield, UserCog, ListChecks, HardDrive, HandCoins, Trophy, Award } from 'lucide-react';
import { featuresOf } from '@/lib/sport/sport';
import { useAuth } from '@/features/authentication/AuthContext';
import { useTournament } from '@/features/tournament/TournamentContext';
import { RailLayout, type RailItem } from './RailLayout';

const ADMIN_ITEMS: RailItem[] = [
  { label: 'Overview', title: 'Overview', path: '/admin', icon: LayoutDashboard, end: true },
  { label: 'Setup', title: 'Setup checklist', path: '/admin/setup', icon: ListChecks },
  { label: 'Settings', title: 'Tournament settings', path: '/admin/settings', icon: Settings },
  { label: 'Members', title: 'Tournament members', path: '/admin/members', icon: UserCog },
  { label: 'Storage', title: 'Photo and logo storage', path: '/admin/storage', icon: HardDrive },
  { label: 'Teams', title: 'Teams', path: '/admin/teams', icon: Users },
  { label: 'Players', title: 'Players roster', path: '/admin/players', icon: UserPlus },
  { label: 'Auction', title: 'Auction controller', path: '/admin/auction', icon: Gavel, auction: true, fill: true },
  { label: 'Fixtures', title: 'Fixtures and scheduler', path: '/admin/fixtures', icon: Calendar },
  { label: 'Match scorer', title: 'Live match scorer', path: '/admin/matches', icon: PlaySquare },
  { label: 'Standings', title: 'Standings', path: '/admin/standings', icon: BarChart3 },
  { label: 'Player stats', title: 'Player stats: scorers, assists, clean sheets, cards', path: '/admin/stats', icon: Award },
  { label: 'Awards', title: 'End the season: individual awards', path: '/admin/awards', icon: Trophy },
  { label: 'Captains', title: 'Captains and invite links', path: '/admin/captains', icon: Shield },
  { label: 'Funding', title: 'Fund page and payment claims', path: '/admin/funding', icon: HandCoins },
];

/**
 * Badminton (docs/design/BADMINTON.md): no auction, captains or standings (knockout only); the
 * events and their entries live on the Categories page.
 */
const BADMINTON_ITEMS: RailItem[] = [
  ...ADMIN_ITEMS.slice(0, 5),
  { label: 'Categories', title: 'Categories, entries and draws', path: '/admin/categories', icon: Trophy },
  { label: 'Players', title: 'Players', path: '/admin/players', icon: UserPlus },
  { label: 'Fixtures', title: 'Fixtures: times and courts', path: '/admin/fixtures', icon: Calendar },
  { label: 'Player stats', title: 'Player stats', path: '/admin/stats', icon: Award },
  ...ADMIN_ITEMS.filter(i => i.path === '/admin/funding'),
];

export const AdminLayout: React.FC = () => {
  const { profile } = useAuth();
  const { viewer, tournament } = useTournament();
  return (
    <RailLayout
      items={featuresOf(tournament).categories ? BADMINTON_ITEMS : ADMIN_ITEMS}
      area="Admin"
      identity={{ name: profile?.display_name || 'Admin', role: viewer.role === 'owner' ? 'Owner' : 'Co-admin' }}
    />
  );
};
