import React from 'react';
import { PageLoader } from '@/components/ui/Loader';

/**
 * /platform/users/:id (AUTH_PLATFORM_PLAN.md 4.2). Data: platformApi (src/lib/cloudflare/platform.ts), types in
 * src/types/platform.ts.
 * WP-E: One user: panels (Tournaments, Sessions, Activity) and the action menu. data-testid="platform-user", "user-action-*".
 */
export const PlatformUserPage: React.FC = () => <PageLoader label="Loading" />;

export default PlatformUserPage;
