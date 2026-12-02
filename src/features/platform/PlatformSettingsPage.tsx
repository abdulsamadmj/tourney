import React from 'react';
import { PageLoader } from '@/components/ui/Loader';

/**
 * /platform/settings (AUTH_PLATFORM_PLAN.md 4.2). Data: platformApi (src/lib/cloudflare/platform.ts), types in
 * src/types/platform.ts.
 * WP-E: Sign-up mode, Google switch, three limits, suspicious sign-ups. data-testid="platform-settings".
 */
export const PlatformSettingsPage: React.FC = () => <PageLoader label="Loading" />;

export default PlatformSettingsPage;
