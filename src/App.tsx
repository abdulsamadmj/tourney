import React from 'react';
import { BrowserRouter, Routes, Route, Outlet } from 'react-router-dom';
import { AuthProvider } from '@/features/authentication/AuthContext';
import { ToastProvider } from '@/components/ui/Toast';
import { ProtectedRoute } from '@/features/authentication/ProtectedRoute';

// Layouts
import { Navbar } from '@/components/layout/Navbar';
import { Footer } from '@/components/layout/Footer';
import { AdminLayout } from '@/components/layout/AdminLayout';
import { CaptainLayout } from '@/components/layout/CaptainLayout';

// Public Pages
import { HomePage } from '@/features/public/HomePage';
import { PublicLiveAuctionPage } from '@/features/auction/PublicLiveAuctionPage';
import { PublicFixturesPage } from '@/features/fixtures/PublicFixturesPage';
import { MatchDetailsPage } from '@/features/matches/MatchDetailsPage';
import { StandingsPage } from '@/features/standings/StandingsPage';
import { PublicTeamsPage } from '@/features/public/PublicTeamsPage';
import { PublicTeamDetailsPage } from '@/features/public/PublicTeamDetailsPage';
import { LoginPage } from '@/features/authentication/LoginPage';

// Admin Pages
import { AdminOverview } from '@/features/admin/AdminOverview';
import { TournamentSettingsPage } from '@/features/admin/TournamentSettingsPage';
import { TeamsManagementPage } from '@/features/admin/TeamsManagementPage';
import { PlayersManagementPage } from '@/features/admin/PlayersManagementPage';
import { AdminAuctionController } from '@/features/auction/AdminAuctionController';
import { AdminFixturesPage } from '@/features/fixtures/AdminFixturesPage';
import { AdminMatchScorerPage } from '@/features/matches/AdminMatchScorerPage';
import { CaptainProvisioningPage } from '@/features/admin/CaptainProvisioningPage';

// Captain Pages
import { CaptainOverview } from '@/features/captain/CaptainOverview';
import { CaptainSquadPage } from '@/features/captain/CaptainSquadPage';
import { CaptainAuctionBiddingPage } from '@/features/auction/CaptainAuctionBiddingPage';
import { CaptainWalletPage } from '@/features/captain/CaptainWalletPage';
import { CaptainFixturesPage } from '@/features/captain/CaptainFixturesPage';

// Public Layout Wrapper
const PublicLayout: React.FC = () => {
  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      <Navbar />
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <Outlet />
      </main>
      <Footer />
    </div>
  );
};

export const App: React.FC = () => {
  return (
    <AuthProvider>
      <ToastProvider>
        <BrowserRouter>
          <Routes>
            {/* Public Visitor Routes */}
            <Route element={<PublicLayout />}>
              <Route path="/" element={<HomePage />} />
              <Route path="/auction" element={<PublicLiveAuctionPage />} />
              <Route path="/fixtures" element={<PublicFixturesPage />} />
              <Route path="/matches/:matchId" element={<MatchDetailsPage />} />
              <Route path="/standings" element={<StandingsPage />} />
              <Route path="/teams" element={<PublicTeamsPage />} />
              <Route path="/teams/:teamId" element={<PublicTeamDetailsPage />} />
              <Route path="/login" element={<LoginPage />} />
            </Route>

            {/* Admin Dashboard Protected Routes */}
            <Route
              path="/admin"
              element={
                <ProtectedRoute allowedRole="admin">
                  <AdminLayout />
                </ProtectedRoute>
              }
            >
              <Route index element={<AdminOverview />} />
              <Route path="settings" element={<TournamentSettingsPage />} />
              <Route path="teams" element={<TeamsManagementPage />} />
              <Route path="players" element={<PlayersManagementPage />} />
              <Route path="auction" element={<AdminAuctionController />} />
              <Route path="fixtures" element={<AdminFixturesPage />} />
              <Route path="matches" element={<AdminMatchScorerPage />} />
              <Route path="standings" element={<StandingsPage />} />
              <Route path="captains" element={<CaptainProvisioningPage />} />
            </Route>

            {/* Captain Dashboard Protected Routes */}
            <Route
              path="/captain"
              element={
                <ProtectedRoute allowedRole="captain">
                  <CaptainLayout />
                </ProtectedRoute>
              }
            >
              <Route index element={<CaptainOverview />} />
              <Route path="squad" element={<CaptainSquadPage />} />
              <Route path="auction" element={<CaptainAuctionBiddingPage />} />
              <Route path="wallet" element={<CaptainWalletPage />} />
              <Route path="fixtures" element={<CaptainFixturesPage />} />
            </Route>
          </Routes>
        </BrowserRouter>
      </ToastProvider>
    </AuthProvider>
  );
};

export default App;
