import React from 'react';
import { PageLoader } from '@/components/ui/Loader';

/**
 * /platform (AUTH_PLATFORM_PLAN.md 4.2). Data: platformApi (src/lib/cloudflare/platform.ts), types in
 * src/types/platform.ts.
 * WP-E: Overview: six figures, "Pause sign-ups" switch, recent activity. data-testid="platform-overview".
 */
export const PlatformOverviewPage: React.FC = () => <PageLoader label="Loading" />;

export default PlatformOverviewPage;
