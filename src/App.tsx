import React from 'react';
import { BrowserRouter, Routes, Route, Outlet } from 'react-router-dom';
import { AuthProvider } from '@/features/authentication/AuthContext';
import { ToastProvider } from '@/components/ui/Toast';
import { ProtectedRoute } from '@/features/authentication/ProtectedRoute';
import { ThemeProvider } from '@/theme/ThemeProvider';

// Layouts
import { Navbar } from '@/components/layout/Navbar';
import { Footer } from '@/components/layout/Footer';
import { AdminLayout } from '@/components/layout/AdminLayout';
import { CaptainLayout } from '@/components/layout/CaptainLayout';

// Public Pages
import { HomePage } from '@/features/public/HomePage';
import { LiveAuctionScreen } from '@/features/auction/LiveAuctionScreen';
import { PublicFixturesPage } from '@/features/fixtures/PublicFixturesPage';
import { MatchDetailsPage } from '@/features/matches/MatchDetailsPage';
import { StandingsPage } from '@/features/standings/StandingsPage';
import { PublicTeamsPage } from '@/features/public/PublicTeamsPage';
import { PublicTeamDetailsPage } from '@/features/public/PublicTeamDetailsPage';
import { LoginPage } from '@/features/authentication/LoginPage';
import { InvitePage } from '@/features/authentication/InvitePage';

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
    <div className="tf-shell flex flex-col">
      <Navbar />
      <main className="tf-container flex-1 pt-6 sm:pt-8 pb-16">
        <Outlet />
      </main>
      <Footer />
    </div>
  );
};

export const App: React.FC = () => {
  return (
    <ThemeProvider>
      <AuthProvider>
        <ToastProvider>
          <BrowserRouter>
            <Routes>
              {/* Full-viewport live auction stage (no site navbar/footer) */}
              <Route path="/auction" element={<LiveAuctionScreen />} />
              {/* Captain invite link: /invite#<token> */}
              <Route path="/invite" element={<InvitePage />} />

              {/* Public Visitor Routes */}
              <Route element={<PublicLayout />}>
                <Route path="/" element={<HomePage />} />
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
    </ThemeProvider>
  );
};

export default App;
