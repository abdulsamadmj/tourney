import React from 'react';
import { PageLoader } from '@/components/ui/Loader';

/**
 * /platform/users (AUTH_PLATFORM_PLAN.md 4.2). Data: platformApi (src/lib/cloudflare/platform.ts), types in
 * src/types/platform.ts.
 * WP-E: Users table with search, kind and status filters, "Load more". data-testid="platform-users", "platform-user-row".
 */
export const PlatformUsersPage: React.FC = () => <PageLoader label="Loading" />;

export default PlatformUsersPage;
