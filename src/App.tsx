import React from 'react';
import { BrowserRouter, Routes, Route, Outlet, Navigate } from 'react-router-dom';
import { AuthProvider } from '@/features/authentication/AuthContext';
import { ToastProvider } from '@/components/ui/Toast';
import { RequireOrganiser, RequirePlatformAdmin, RequireTournamentRole } from '@/features/authentication/ProtectedRoute';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { TournamentProvider } from '@/features/tournament/TournamentContext';
import { LegacyRedirect } from '@/features/authentication/LegacyRedirect';
import { PUBLIC_DEMO } from '@/lib/demoFlags';
import { INITIAL_TOURNAMENT } from '@/lib/demo/seed';
import { tPath } from '@/lib/tournament/paths';
import { RouteMeta } from '@/lib/seo/RouteMeta';

/** Auction Wrapped: the public story page, and the dev-only slide preview for skin authors. */
const WrappedPage = React.lazy(() => import('@/features/auction/wrapped/WrappedPage'));
const WrappedDevPreview = React.lazy(() => import('@/features/auction/wrapped/WrappedDevPreview'));
/** Dev-only preview of the link preview cards (`/dev/og?kind=&theme=`), same builds as `/dev/wrapped`. */
const OgDevPreview = React.lazy(() => import('@/features/og/OgDevPreview'));
/** Dev-only preview of the tournament dashboard screens (`/dev/tournament`), same builds as `/dev/wrapped`. */
const TournamentDevPreview = React.lazy(() => import('@/features/tournament/live/visuals/TournamentDevPreview'));
/** Player module (docs/design/MATCHDAY.md): a player's home, public player pages, the stats page. */
const PlayerHomePage = React.lazy(() => import('@/features/player/PlayerHomePage'));
const PublicPlayerPage = React.lazy(() => import('@/features/player/PublicPlayerPage'));
const StatsPage = React.lazy(() => import('@/features/player/StatsPage'));
const AwardsPage = React.lazy(() => import('@/features/awards/AwardsPage'));
const AdminAwardsPage = React.lazy(() => import('@/features/awards/AdminAwardsPage'));
/** Referee console (docs/design/MATCHDAY.md): referees and admins of the tournament, mobile first. */
const RefereeConsole = React.lazy(() => import('@/features/referee/RefereeConsole'));
/** Auction replay: the finished auction played back on the big-screen stage (public). */
const ReplayPage = React.lazy(() => import('@/features/auction/replay/ReplayPage'));
/** `/dev/wrapped` exists in `vite dev` and the public demo build only. */
const WRAPPED_DEV = import.meta.env.DEV || PUBLIC_DEMO;

// Layouts
import { Navbar } from '@/components/layout/Navbar';
import { Footer } from '@/components/layout/Footer';
import { AdminLayout } from '@/components/layout/AdminLayout';
import { CaptainLayout } from '@/components/layout/CaptainLayout';
import { PlatformLayout } from '@/components/layout/PlatformLayout';
import { ImpersonationBanner } from '@/components/layout/ImpersonationBanner';

// Platform pages (outside any tournament)
import { LandingPage } from '@/features/public/LandingPage';
import { NotFoundPage } from '@/features/public/NotFoundPage';
import { LoginPage } from '@/features/authentication/LoginPage';
import { SignupPage } from '@/features/authentication/SignupPage';
import { JoinPage } from '@/features/authentication/JoinPage';
import { InvitePage } from '@/features/authentication/InvitePage';
import { RecoverPage } from '@/features/authentication/RecoverPage';
import { DashboardPage } from '@/features/dashboard/DashboardPage';
import { NewTournamentPage } from '@/features/dashboard/NewTournamentPage';
import { AccountPage } from '@/features/dashboard/AccountPage';
import { PrivacyPage } from '@/features/public/PrivacyPage';
import { TermsPage } from '@/features/public/TermsPage';

// Platform console (docs/design/AUTH_PLATFORM_PLAN.md 4.2)
import { PlatformOverviewPage } from '@/features/platform/PlatformOverviewPage';
import { PlatformUsersPage } from '@/features/platform/PlatformUsersPage';
import { PlatformUserPage } from '@/features/platform/PlatformUserPage';
import { PlatformTournamentsPage } from '@/features/platform/PlatformTournamentsPage';
import { PlatformSettingsPage } from '@/features/platform/PlatformSettingsPage';
import { PlatformAuditPage } from '@/features/platform/PlatformAuditPage';

// Public tournament pages
import { HomePage } from '@/features/public/HomePage';
import { LiveAuctionScreen, AuctionToLiveRedirect } from '@/features/auction/LiveAuctionScreen';
import { PublicFixturesPage } from '@/features/fixtures/PublicFixturesPage';
import { MatchDetailsPage } from '@/features/matches/MatchDetailsPage';
import { StandingsPage } from '@/features/standings/StandingsPage';
import { PublicTeamsPage } from '@/features/public/PublicTeamsPage';
import { PublicTeamDetailsPage } from '@/features/public/PublicTeamDetailsPage';
import { FundPage } from '@/features/funding/FundPage';
import { BadmintonDrawsPage } from '@/features/badminton/BadmintonDraws';

// Admin Pages
import { AdminOverview } from '@/features/admin/AdminOverview';
import { SetupPage } from '@/features/admin/SetupPage';
import { MembersPage } from '@/features/admin/MembersPage';
import { StoragePage } from '@/features/admin/StoragePage';
import { TournamentSettingsPage } from '@/features/admin/TournamentSettingsPage';
import { TeamsManagementPage } from '@/features/admin/TeamsManagementPage';
import { PlayersManagementPage } from '@/features/admin/PlayersManagementPage';
import { AdminAuctionController } from '@/features/auction/AdminAuctionController';
import { AdminFixturesPage } from '@/features/fixtures/AdminFixturesPage';
import { AdminMatchScorerPage } from '@/features/matches/AdminMatchScorerPage';
import { CaptainProvisioningPage } from '@/features/admin/CaptainProvisioningPage';
import { SoundboardConsole } from '@/features/soundboard/SoundboardConsole';
import { AdminFundingPage } from '@/features/funding/AdminFundingPage';
import { AdminCategoriesPage } from '@/features/badminton/AdminCategoriesPage';

// Captain Pages
import { CaptainOverview } from '@/features/captain/CaptainOverview';
import { CaptainSquadPage } from '@/features/captain/CaptainSquadPage';
import { CaptainAuctionBiddingPage } from '@/features/auction/CaptainAuctionBiddingPage';
import { CaptainWalletPage } from '@/features/captain/CaptainWalletPage';
import { CaptainFixturesPage } from '@/features/captain/CaptainFixturesPage';
import { CaptainNextLineup } from '@/features/captain/CaptainNextLineup';
// Match-day lineups (captain: own team; admin: either team)
import { CaptainLineupAlias, LineupEditorPage } from '@/features/matchday/lineup/LineupEditorPage';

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

/**
 * One-screen pages (the fund): the navbar, then the page fills the rest of the viewport with no
 * footer and no page scroll. Long lists scroll inside their own panels; a viewport too short for
 * the page (a phone held sideways) scrolls the main area instead of clipping it.
 */
const FitLayout: React.FC = () => {
  return (
    <div className="tf-shell flex flex-col h-dvh overflow-hidden">
      <Navbar />
      <main className="tf-container flex-1 min-h-0 overflow-y-auto py-3 sm:py-5">
        <Outlet />
      </main>
    </div>
  );
};

/** Pre-multi-tenant paths (a splat also matches the bare path): each redirects to the same sub-path under /t/<slug>. */
const LEGACY_PATHS = ['/auction', '/live', '/fixtures', '/standings', '/teams/*', '/matches/*', '/admin/*', '/captain/*'];

/**
 * Route map (docs/design/MULTI_TENANT.md section 4.1). Everything inside a tournament lives under
 * /t/:slug, inside TournamentProvider (which sets the active slug for the data layer).
 */
export const App: React.FC = () => {
  return (
    <ThemeProvider>
      <AuthProvider>
        <ToastProvider>
          <BrowserRouter>
            {/* "Viewing as" bar on every route while a platform admin impersonates someone */}
            <ImpersonationBanner />
            {/* Title, description and link-preview tags of site pages (tournament pages: TournamentProvider) */}
            <RouteMeta />
            <Routes>
              {/* Captain invite link: /invite#<token> */}
              <Route path="/invite" element={<InvitePage />} />
              {/* Break-glass organiser recovery link: /recover#<token> (scripts/cf-platform.ts) */}
              <Route path="/recover" element={<RecoverPage />} />
              {WRAPPED_DEV && (
                <Route
                  path="/dev/og"
                  element={
                    <React.Suspense fallback={null}>
                      <OgDevPreview />
                    </React.Suspense>
                  }
                />
              )}
              {WRAPPED_DEV && (
                <Route
                  path="/dev/tournament"
                  element={
                    <React.Suspense fallback={null}>
                      <TournamentDevPreview />
                    </React.Suspense>
                  }
                />
              )}
              {WRAPPED_DEV && (
                <Route
                  path="/dev/wrapped"
                  element={
                    <React.Suspense fallback={null}>
                      <WrappedDevPreview />
                    </React.Suspense>
                  }
                />
              )}

              {/* Platform pages */}
              <Route element={<PublicLayout />}>
                <Route
                  path="/"
                  element={PUBLIC_DEMO ? <Navigate to={tPath(INITIAL_TOURNAMENT.slug)} replace /> : <LandingPage />}
                />
                <Route path="/login" element={<LoginPage />} />
                <Route path="/signup" element={<SignupPage />} />
                <Route path="/join" element={<JoinPage />} />
                <Route path="/dashboard" element={<RequireOrganiser><DashboardPage /></RequireOrganiser>} />
                <Route path="/new" element={<RequireOrganiser><NewTournamentPage /></RequireOrganiser>} />
                <Route path="/account" element={<RequireOrganiser><AccountPage /></RequireOrganiser>} />
                <Route path="/privacy" element={<PrivacyPage />} />
                <Route path="/terms" element={<TermsPage />} />
              </Route>

              {/* Platform console: platform admins only (everyone else: not found) */}
              <Route
                path="/platform"
                element={
                  <RequirePlatformAdmin>
                    <PlatformLayout />
                  </RequirePlatformAdmin>
                }
              >
                <Route index element={<PlatformOverviewPage />} />
                <Route path="users" element={<PlatformUsersPage />} />
                <Route path="users/:id" element={<PlatformUserPage />} />
                <Route path="tournaments" element={<PlatformTournamentsPage />} />
                <Route path="settings" element={<PlatformSettingsPage />} />
                <Route path="audit" element={<PlatformAuditPage />} />
                <Route path="*" element={<NotFoundPage />} />
              </Route>

              {/* One tournament */}
              <Route path="/t/:slug" element={<TournamentProvider />}>
                {/* Tournament dashboard: full-viewport big screen (auction, rounds, draws, matches; no site chrome) */}
                <Route path="live" element={<LiveAuctionScreen />} />
                {/* The old big-screen URL (shared links, kiosks): to /live, query string and hash kept */}
                <Route path="auction" element={<AuctionToLiveRedirect />} />
                {/* Auction Wrapped story (public like the big screen, no site chrome) */}
                <Route
                  path="wrapped"
                  element={
                    <React.Suspense fallback={<div className="fixed inset-0 bg-black" />}>
                      <WrappedPage />
                    </React.Suspense>
                  }
                />
                {/* Auction replay on the big-screen stage (public like the big screen, no site chrome) */}
                <Route
                  path="replay"
                  element={
                    <React.Suspense fallback={<div className="fixed inset-0 bg-bg" />}>
                      <ReplayPage />
                    </React.Suspense>
                  }
                />

                <Route element={<PublicLayout />}>
                  <Route index element={<HomePage />} />
                  <Route path="fixtures" element={<PublicFixturesPage />} />
                  <Route path="matches/:matchId" element={<MatchDetailsPage />} />
                  <Route path="standings" element={<StandingsPage />} />
                  {/* Badminton: the draw of each category (docs/design/BADMINTON.md) */}
                  <Route path="draws" element={<BadmintonDrawsPage />} />
                  <Route path="teams" element={<PublicTeamsPage />} />
                  <Route path="teams/:teamId" element={<PublicTeamDetailsPage />} />
                  {/* Player module: a signed-in player's home, public player pages, stats */}
                  <Route path="me" element={<React.Suspense fallback={null}><PlayerHomePage /></React.Suspense>} />
                  <Route path="players/:playerId" element={<React.Suspense fallback={null}><PublicPlayerPage /></React.Suspense>} />
                  <Route path="stats" element={<React.Suspense fallback={null}><StatsPage /></React.Suspense>} />
                  <Route path="awards" element={<React.Suspense fallback={null}><AwardsPage /></React.Suspense>} />
                </Route>
                <Route element={<FitLayout />}>
                  <Route path="fund" element={<FundPage />} />
                </Route>

                {/* Referee console: the tournament's referees and admins (the page checks), no site chrome */}
                {['referee', 'referee/:matchId'].map(p => (
                  <Route
                    key={p}
                    path={p}
                    element={
                      <React.Suspense fallback={<div className="tf-shell min-h-dvh" />}>
                        <RefereeConsole />
                      </React.Suspense>
                    }
                  />
                ))}

                {/* Soundboard console: organisers only, full screen in its own tab (no admin rail) */}
                <Route
                  path="admin/soundboard"
                  element={
                    <RequireTournamentRole need="manager">
                      <SoundboardConsole />
                    </RequireTournamentRole>
                  }
                />

                {/* Organisers of this tournament (owner or co-admin) */}
                <Route
                  path="admin"
                  element={
                    <RequireTournamentRole need="manager">
                      <AdminLayout />
                    </RequireTournamentRole>
                  }
                >
                  <Route index element={<AdminOverview />} />
                  <Route path="setup" element={<SetupPage />} />
                  <Route path="settings" element={<TournamentSettingsPage />} />
                  <Route path="teams" element={<TeamsManagementPage />} />
                  {/* Badminton: categories, courts, entries and draws */}
                  <Route path="categories" element={<AdminCategoriesPage />} />
                  <Route path="players" element={<PlayersManagementPage />} />
                  <Route path="auction" element={<AdminAuctionController />} />
                  <Route path="fixtures" element={<AdminFixturesPage />} />
                  <Route path="matches" element={<AdminMatchScorerPage />} />
                  <Route path="matches/:matchId/lineup" element={<LineupEditorPage mode="admin" />} />
                  <Route path="standings" element={<StandingsPage />} />
                  <Route path="stats" element={<React.Suspense fallback={null}><StatsPage /></React.Suspense>} />
                  <Route path="awards" element={<React.Suspense fallback={null}><AdminAwardsPage /></React.Suspense>} />
                  <Route path="captains" element={<CaptainProvisioningPage />} />
                  <Route path="members" element={<MembersPage />} />
                  <Route path="storage" element={<StoragePage />} />
                  <Route path="funding" element={<AdminFundingPage />} />
                </Route>

                {/* Captains of this tournament */}
                <Route
                  path="captain"
                  element={
                    <RequireTournamentRole need="captain">
                      <CaptainLayout />
                    </RequireTournamentRole>
                  }
                >
                  <Route index element={<CaptainOverview />} />
                  <Route path="squad" element={<CaptainSquadPage />} />
                  <Route path="auction" element={<CaptainAuctionBiddingPage />} />
                  <Route path="wallet" element={<CaptainWalletPage />} />
                  <Route path="fixtures" element={<CaptainFixturesPage />} />
                  <Route path="fixtures/:matchId/lineup" element={<LineupEditorPage mode="captain" />} />
                  <Route path="matches/:matchId/lineup" element={<CaptainLineupAlias />} />
                  <Route path="lineup/next" element={<CaptainNextLineup />} />
                </Route>

                <Route element={<PublicLayout />}>
                  <Route path="*" element={<NotFoundPage />} />
                </Route>
              </Route>

              {/* Old flat URLs: keep sub-path, query and hash */}
              {LEGACY_PATHS.map(path => (
                <Route key={path} path={path} element={<LegacyRedirect />} />
              ))}

              <Route element={<PublicLayout />}>
                <Route path="*" element={<NotFoundPage />} />
              </Route>
            </Routes>
          </BrowserRouter>
        </ToastProvider>
      </AuthProvider>
    </ThemeProvider>
  );
};

export default App;
