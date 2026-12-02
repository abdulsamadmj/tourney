// WP4: implement the widget (docs/design/MULTI_TENANT.md section 4.4, "Turnstile widget").
import React from 'react';

export interface TurnstileProps {
  /** config.turnstile_site_key. Without one the widget renders nothing (localhost, demo). */
  siteKey: string | null;
  /** A fresh token after the challenge passes; null when it expires or errors (the widget resets). */
  onToken: (token: string | null) => void;
  /** Turnstile `action` (analytics label), e.g. 'signup'. */
  action?: string;
  className?: string;
}

/**
 * Cloudflare Turnstile, explicit render. Loads https://challenges.cloudflare.com/turnstile/v0/api.js
 * on demand. Placeholder: renders nothing.
 */
export const Turnstile: React.FC<TurnstileProps> = () => null;

export default Turnstile;
