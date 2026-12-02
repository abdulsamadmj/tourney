import React from 'react';
import { Link } from 'react-router-dom';
import { buttonClass } from '@/components/ui/Button';

/** Any URL the router does not know. */
export const NotFoundPage: React.FC = () => (
  <div className="py-24 flex items-center justify-center">
    <div className="tf-panel w-full max-w-sm p-6 text-center space-y-4" data-testid="not-found-page">
      <p className="tf-label">404</p>
      <h1 className="tf-display text-xl">Page not found</h1>
      <p className="text-sm text-muted">This page does not exist or has moved.</p>
      <Link to="/" className={buttonClass('primary', 'sm')}>
        Home
      </Link>
    </div>
  </div>
);

export default NotFoundPage;
