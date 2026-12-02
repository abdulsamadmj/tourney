import React from 'react';
import { Outlet } from 'react-router-dom';

/**
 * /platform console layout (AUTH_PLATFORM_PLAN.md 4.2).
 * WP-E: RailLayout with five items (Overview, Users, Tournaments, Settings, Audit log), area "Platform".
 * Placeholder: renders the page without the rail.
 */
export const PlatformLayout: React.FC = () => (
  <div className="tf-shell">
    <main className="tf-container pt-6 pb-16">
      <Outlet />
    </main>
  </div>
);

export default PlatformLayout;
