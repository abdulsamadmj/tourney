import { BACKEND } from './backend';

/**
 * Public demo build (`npm run build:demo`): VITE_PUBLIC_DEMO=true. Only honoured together
 * with VITE_BACKEND=demo, i.e. the offline localStorage store with no server behind it, so
 * turning on role switching there cannot expose anything real.
 */
export const PUBLIC_DEMO = BACKEND === 'demo' && import.meta.env.VITE_PUBLIC_DEMO === 'true';

/**
 * Demo role switching (`?as=admin|captain|spectator`, `?team=<slug>`, the login page's role
 * buttons): in `vite dev` with VITE_DEMO_MODE=true, or in the public demo build.
 */
export const DEMO_SWITCHING = (import.meta.env.DEV && import.meta.env.VITE_DEMO_MODE === 'true') || PUBLIC_DEMO;
