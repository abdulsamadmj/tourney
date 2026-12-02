import React from 'react';
import { PageLoader } from '@/components/ui/Loader';

/**
 * /terms: loads signed out, linked from the landing page footer (AUTH_PLATFORM_PLAN.md 6, item 6).
 * WP-F: Terms of use (checklist item 6 template).
 */
export const TermsPage: React.FC = () => <PageLoader label="Loading" />;

export default TermsPage;
