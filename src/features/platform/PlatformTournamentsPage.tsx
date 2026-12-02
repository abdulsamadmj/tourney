import React from 'react';
import { PageLoader } from '@/components/ui/Loader';

/**
 * /platform/tournaments (AUTH_PLATFORM_PLAN.md 4.2). Data: platformApi (src/lib/cloudflare/platform.ts), types in
 * src/types/platform.ts.
 * WP-E: Tournaments table with storage column and row menu. data-testid="platform-tournaments", "platform-tournament-row".
 */
export const PlatformTournamentsPage: React.FC = () => <PageLoader label="Loading" />;

export default PlatformTournamentsPage;
