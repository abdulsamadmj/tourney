/**
 * Platform settings (table platform_settings, migration 0006; docs/design/AUTH_PLATFORM_PLAN.md 3.3).
 *
 * Keys: signup_mode, google_signin, tournaments_per_account, max_live_auctions, signups_global_day.
 * A missing row means the default (the constants of worker/limits.ts, sign-up `open`, Google `off`).
 * Values are JSON. Settings are read at most once per request (cached on the Ctx).
 */
import type { PlatformSettings, PlatformSettingsPatch, SignupMode } from '../../src/types/platform';
import type { Ctx } from '../context';
import { badRequest } from '../http';
import { MAX_LIVE_AUCTIONS, MAX_TOURNAMENTS_PER_ACCOUNT, SIGNUPS_GLOBAL_DAY } from '../limits';

/** Bounds of the numeric settings (inclusive). */
export const SETTING_BOUNDS = {
  tournaments_per_account: { min: 1, max: 20 },
  max_live_auctions: { min: 1, max: 8 },
  signups_global_day: { min: 0, max: 1000 },
} as const;

export const SETTING_KEYS: readonly (keyof PlatformSettings)[] = [
  'signup_mode',
  'google_signin',
  'tournaments_per_account',
  'max_live_auctions',
  'signups_global_day',
];

/**
 * Defaults, i.e. today's behaviour. A function, not a constant: limits.ts imports this module and
 * this module must not read limits.ts values at load time (import cycle).
 */
export function settingDefaults(): PlatformSettings {
  return {
    signup_mode: 'open',
    google_signin: 'off',
    tournaments_per_account: MAX_TOURNAMENTS_PER_ACCOUNT,
    max_live_auctions: MAX_LIVE_AUCTIONS,
    signups_global_day: SIGNUPS_GLOBAL_DAY,
  };
}

const MODES: readonly SignupMode[] = ['open', 'invite', 'closed'];
const STRICTNESS: Record<SignupMode, number> = { open: 0, invite: 1, closed: 2 };

/** SIGNUP_MODE var: open | invite | closed (anything else: closed). */
export function signupModeVar(env: Pick<Env, 'SIGNUP_MODE'>): SignupMode {
  const v = (env.SIGNUP_MODE ?? '').trim().toLowerCase();
  return v === 'open' || v === 'invite' ? v : 'closed';
}

/** The stricter of two sign-up modes (closed > invite > open). */
export function stricterMode(a: SignupMode, b: SignupMode): SignupMode {
  return STRICTNESS[a] >= STRICTNESS[b] ? a : b;
}

/** One setting value, validated; throws 400 with details.field. */
function validValue<K extends keyof PlatformSettings>(key: K, value: unknown): PlatformSettings[K] {
  switch (key) {
    case 'signup_mode':
      if (typeof value === 'string' && (MODES as readonly string[]).includes(value)) return value as PlatformSettings[K];
      throw badRequest('signup_mode must be open, invite or closed.', { field: key });
    case 'google_signin':
      if (value === 'on' || value === 'off') return value as PlatformSettings[K];
      throw badRequest('google_signin must be on or off.', { field: key });
    default: {
      const b = SETTING_BOUNDS[key as keyof typeof SETTING_BOUNDS];
      if (typeof value === 'number' && Number.isInteger(value) && value >= b.min && value <= b.max) return value as PlatformSettings[K];
      throw badRequest(`${key} must be a whole number from ${b.min} to ${b.max}.`, { field: key });
    }
  }
}

/** Validates a PATCH /api/platform/settings body (pure). Unknown keys and bad values: 400. */
export function validateSettingsPatch(body: Record<string, unknown>): PlatformSettingsPatch {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body)) {
    if (!(SETTING_KEYS as readonly string[]).includes(key)) throw badRequest(`Unknown setting: ${key}`, { field: key });
    out[key] = validValue(key as keyof PlatformSettings, value);
  }
  if (!Object.keys(out).length) throw badRequest('No settings to change.');
  return out as PlatformSettingsPatch;
}

/** Settings from platform_settings rows; a missing or invalid row falls back to the default. */
export function parseSettingRows(rows: readonly { key: string; value: string }[]): PlatformSettings {
  const s = settingDefaults() as unknown as Record<string, unknown>;
  for (const row of rows) {
    if (!(SETTING_KEYS as readonly string[]).includes(row.key)) continue;
    try {
      s[row.key] = validValue(row.key as keyof PlatformSettings, JSON.parse(row.value));
    } catch {
      // keep the default
    }
  }
  return s as unknown as PlatformSettings;
}

/** The query whose rows parseSettingRows takes (for callers that batch it with other reads). */
export const SETTINGS_SQL = 'SELECT key, value FROM platform_settings';

const cache = new WeakMap<object, Promise<PlatformSettings>>();

/** All settings, defaults filled in. One query per request (cached on the Ctx). */
export function getSettings(c: Pick<Ctx, 'env'>): Promise<PlatformSettings> {
  let p = cache.get(c);
  if (!p) {
    p = c.env.DB.prepare(SETTINGS_SQL)
      .all<{ key: string; value: string }>()
      .then(r => parseSettingRows(r.results ?? []));
    cache.set(c, p);
  }
  return p;
}

/** Drops the per-request cache (after PATCH /api/platform/settings). */
export function forgetSettings(c: Pick<Ctx, 'env'>): void {
  cache.delete(c);
}

/** UPSERT statements for a validated patch (put them in the batch with the audit row). */
export function settingStatements(c: Pick<Ctx, 'env'>, patch: PlatformSettingsPatch, updatedBy: string | null): D1PreparedStatement[] {
  const at = new Date().toISOString();
  return Object.entries(patch).map(([key, value]) =>
    c.env.DB.prepare(
      `INSERT INTO platform_settings (key, value, updated_by, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    ).bind(key, JSON.stringify(value), updatedBy, at),
  );
}

/**
 * Sign-up mode in force: the stricter of the SIGNUP_MODE var (kill switch) and the signup_mode
 * setting. Turnstile availability is applied by appConfig / the sign-up route, not here.
 */
export async function effectiveSignupMode(c: Pick<Ctx, 'env'>): Promise<SignupMode> {
  const settings = await getSettings(c);
  return stricterMode(signupModeVar(c.env), settings.signup_mode);
}
