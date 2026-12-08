/**
 * Shared e2e settings: repo paths, ports and the values the runner hands to the specs.
 * Ports default to 4871 (Worker: SPA + API), 4873 (demo build), 9371 (Worker inspector), 4875
 * (fake Google) and 4876 (fake S3); override with E2E_WORKER_PORT, E2E_DEMO_PORT,
 * E2E_INSPECTOR_PORT, E2E_GOOGLE_PORT, E2E_S3_PORT.
 */
import { join, resolve } from 'node:path';

export const ROOT = resolve(import.meta.dirname, '../..');
export const WRANGLER = join(ROOT, 'node_modules/.bin/wrangler');
export const VITE = join(ROOT, 'node_modules/.bin/vite');

export const PORTS = {
  worker: Number(process.env.E2E_WORKER_PORT) || 4871,
  inspector: Number(process.env.E2E_INSPECTOR_PORT) || 9371,
  demo: Number(process.env.E2E_DEMO_PORT) || 4873,
  google: Number(process.env.E2E_GOOGLE_PORT) || 4875,
  s3: Number(process.env.E2E_S3_PORT) || 4876,
};

/** Never bound by the e2e suite (reserved on the shared machine). */
export const RESERVED_PORTS = new Set([8000, 8081, 4321, 5432, 8787, 9229]);

/** Values of the production-like seed (lib/db.ts), passed from the runner to the specs as JSON. */
export interface ProdSeed {
  slug: string;
  tournamentName: string;
  /** admin@tourney.app: platform admin and owner; signs in with its linked Google account (as in production). */
  admin: { email: string; google: { sub: string; email: string } };
  captains: { name: string; team: string; token: string }[];
  players: string[];
  /**
   * Added in the 0020 shape before migration 0021 (lib/db.ts prod0020Sql): a pre-registered player
   * on the first Sim team's squad with a phone and a player sign-in link (0019 player_accounts),
   * and the first captain's account number. 0021 makes the player's login its players.user_id.
   */
  squadMate: { name: string; team: string; phone: string; token: string };
}

export interface E2EContext {
  /** Worker origin: SPA (Cloudflare build) and API. */
  web: string;
  /** Demo build origin (vite preview of dist-demo). */
  demo: string;
  /** Scratch directory for this run (screenshots, downloads, generated CSVs). */
  out: string;
  prod: ProdSeed;
  /** Fake Google origin (lib/fakes.ts); the Worker runs with GOOGLE_OAUTH_MOCK pointing here. */
  google: string;
  /** Fake S3 origin (the tenant bucket) and the port the storage loopback host names. */
  s3: { base: string; port: number };
}

export function e2eContext(): E2EContext {
  const raw = process.env.E2E_CONTEXT;
  if (!raw) throw new Error('E2E_CONTEXT is not set: run the suite with `npm run e2e` (e2e/run.ts), which starts the servers.');
  return JSON.parse(raw) as E2EContext;
}
