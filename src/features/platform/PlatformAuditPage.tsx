import React from 'react';
import { PageLoader } from '@/components/ui/Loader';

/**
 * /platform/audit (AUTH_PLATFORM_PLAN.md 4.2). Data: platformApi (src/lib/cloudflare/platform.ts), types in
 * src/types/platform.ts.
 * WP-E: Audit log table, action filter, "Load more". data-testid="platform-audit".
 */
export const PlatformAuditPage: React.FC = () => <PageLoader label="Loading" />;

export default PlatformAuditPage;
