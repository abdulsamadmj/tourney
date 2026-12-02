import React from 'react';
import { LayoutDashboard, Settings, Users, UserPlus, Gavel, Calendar, PlaySquare, BarChart3, Shield } from 'lucide-react';
import { useAuth } from '@/features/authentication/AuthContext';
import { RailLayout, type RailItem } from './RailLayout';

const ADMIN_ITEMS: RailItem[] = [
  { label: 'Overview', title: 'Overview', path: '/admin', icon: LayoutDashboard, end: true },
  { label: 'Settings', title: 'Tournament settings', path: '/admin/settings', icon: Settings },
  { label: 'Teams', title: 'Teams', path: '/admin/teams', icon: Users },
  { label: 'Players', title: 'Players roster', path: '/admin/players', icon: UserPlus },
  { label: 'Auction', title: 'Auction controller', path: '/admin/auction', icon: Gavel, auction: true, fill: true },
  { label: 'Fixtures', title: 'Fixtures and scheduler', path: '/admin/fixtures', icon: Calendar },
  { label: 'Match scorer', title: 'Live match scorer', path: '/admin/matches', icon: PlaySquare },
  { label: 'Standings', title: 'Standings', path: '/admin/standings', icon: BarChart3 },
  { label: 'Captains', title: 'Captains and invite links', path: '/admin/captains', icon: Shield },
];

export const AdminLayout: React.FC = () => {
  const { profile } = useAuth();
  return (
    <RailLayout
      items={ADMIN_ITEMS}
      area="Admin"
      identity={{ name: profile?.display_name || 'Admin', role: 'Administrator' }}
    />
  );
};
