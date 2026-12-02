import React from 'react';
import { PageLoader } from '@/components/ui/Loader';

/**
 * /privacy: loads signed out, linked from the landing page footer (AUTH_PLATFORM_PLAN.md 6, item 6).
 * WP-F: Privacy policy (checklist item 6 template: operator, contact address, data stored, nothing sold or shared).
 */
export const PrivacyPage: React.FC = () => <PageLoader label="Loading" />;

export default PrivacyPage;
