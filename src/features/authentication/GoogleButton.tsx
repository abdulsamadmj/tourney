import React from 'react';

export interface GoogleButtonProps {
  /** 'continue' (sign in or sign up) or 'link' (Account page, signed in). */
  intent?: 'continue' | 'link';
  /** Same-site path to land on after Google (default /dashboard; /account for link). */
  next?: string;
  /** Pending co-admin invite token (sign-up mode `invite`). */
  inviteToken?: string;
  className?: string;
}

/**
 * "Continue with Google" (docs/design/AUTH_PLATFORM_PLAN.md 4.1).
 * WP-D: tf-btn with the Google "G" as inline SVG; workerAuth.googleStart(...) then
 * window.location.assign(url); renders nothing unless config.google; data-testid="google-button".
 * Placeholder: renders nothing, so every screen looks exactly as today.
 */
export const GoogleButton: React.FC<GoogleButtonProps> = () => null;

export default GoogleButton;
