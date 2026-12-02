import React from 'react';

/**
 * Fixed top bar while a platform admin views the app as someone else (AUTH_PLATFORM_PLAN.md 4.1):
 * "Viewing as <name> (read-only) · Stop". Stop -> platformApi.stopImpersonating() -> /platform/users.
 * WP-D: render when useAuth() exposes `impersonation`; data-testid="impersonation-banner".
 * Placeholder: renders nothing. Mounted once in App.tsx, on every route.
 */
export const ImpersonationBanner: React.FC = () => null;

export default ImpersonationBanner;
