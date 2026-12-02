#!/usr/bin/env node
/**
 * Platform operator SQL: the break-glass path when the /platform console is unreachable
 * (docs/design/AUTH_PLATFORM_PLAN.md 3.4 and 9.2). Prints the SQL and runs nothing: paste it into
 * the D1 console, send it through the Cloudflare API
 * (POST /accounts/<account>/d1/database/<db>/query), or hand it to wrangler:
 *
 *   node scripts/cf-platform.ts list                        # every account: kind, platform role, status, tournaments
 *   node scripts/cf-platform.ts tournaments                 # every tournament with its owner, size and state
 *   node scripts/cf-platform.ts disable <email>             # block sign-in and end every session now
 *   node scripts/cf-platform.ts enable <email>
 *   node scripts/cf-platform.ts make-platform-admin <email>
 *   node scripts/cf-platform.ts revoke-platform-admin <email>   # refused by the SQL when it is the last one
 *   node scripts/cf-platform.ts signup-mode <open|invite|closed>
 *   node scripts/cf-platform.ts audit [rows]                # newest platform audit rows (default 50)
 *
 *   npx wrangler d1 execute tourney --remote --command "$(node scripts/cf-platform.ts disable spam@x.io)"
 *
 * Every change also writes a platform_audit row (actor_email 'cli'), as the console does.
 * A disabled account cannot sign in, its sessions (auth_sessions and sessions) end, and its
 * tournaments stay. Closing sign-up can also be done with the SIGNUP_MODE var (the kill switch).
 */
const [command, arg] = process.argv.slice(2);
const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
const USAGE =
  'usage: node scripts/cf-platform.ts list | tournaments | disable <email> | enable <email> | make-platform-admin <email> | ' +
  'revoke-platform-admin <email> | signup-mode <open|invite|closed> | audit [rows]';
const fail = (m: string): never => {
  console.error(`error: ${m}`);
  console.error(USAGE);
  process.exit(1);
};

function email(): string {
  const e = arg?.trim().toLowerCase() ?? fail(`${command} needs an email`);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) fail(`invalid email ${e}`);
  return e;
}

const NOW = `strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`;

/** INSERT of a platform_audit row about the user with email `e` (actor 'cli'), when `when` holds after the change. */
function auditUser(action: string, e: string, when = '1'): string {
  return `INSERT INTO platform_audit (actor_email, action, target_type, target_id, target_label, detail)
SELECT 'cli', '${action}', 'user', id, email, '{"via":"cf-platform"}' FROM auth_users WHERE email = ${e} AND ${when};`;
}

function platformSql(cmd: string | undefined, target: () => string, extra?: string): string {
  switch (cmd) {
    case 'list':
      return `SELECT u.email, COALESCE(NULLIF(u.name, ''), p.display_name) AS name, COALESCE(p.role, 'admin') AS kind,
       u.platform_role, u.disabled, u.disabled_reason, u.created_at, u.last_sign_in_at,
       (SELECT group_concat(a.provider_id) FROM auth_accounts a WHERE a.user_id = u.id) AS methods,
       (SELECT COUNT(*) FROM tournament_members m WHERE m.user_id = u.id AND m.role = 'owner') AS owns,
       (SELECT COUNT(*) FROM tournament_members m WHERE m.user_id = u.id AND m.role = 'admin') AS co_admin_of
  FROM auth_users u LEFT JOIN profiles p ON p.id = u.id
 WHERE COALESCE(p.role, 'admin') = 'admin'
 ORDER BY u.created_at DESC;`;
    case 'tournaments':
      return `SELECT t.slug, t.name, t.is_public, t.status, t.disabled_at, t.created_at, u.email AS owner,
       (SELECT COUNT(*) FROM teams WHERE tournament_id = t.id) AS teams,
       (SELECT COUNT(*) FROM players WHERE tournament_id = t.id) AS players,
       t.media_bytes, t.media_count, (SELECT status FROM auctions WHERE tournament_id = t.id) AS auction
  FROM tournaments t
  LEFT JOIN tournament_members m ON m.tournament_id = t.id AND m.role = 'owner'
  LEFT JOIN auth_users u ON u.id = m.user_id
 ORDER BY t.created_at DESC;`;
    case 'disable': {
      const e = q(target());
      return `UPDATE auth_users SET disabled = 1, disabled_reason = 'Disabled with cf-platform', disabled_until = NULL, updated_at = ${NOW} WHERE email = ${e};
DELETE FROM auth_sessions WHERE user_id = (SELECT id FROM auth_users WHERE email = ${e});
DELETE FROM sessions WHERE user_id = (SELECT id FROM auth_users WHERE email = ${e});
${auditUser('user.disable', e)}`;
    }
    case 'enable': {
      const e = q(target());
      return `UPDATE auth_users SET disabled = 0, disabled_reason = NULL, disabled_until = NULL, updated_at = ${NOW} WHERE email = ${e};
${auditUser('user.enable', e)}`;
    }
    case 'make-platform-admin': {
      const e = q(target());
      return `UPDATE auth_users SET platform_role = 'admin', is_platform_admin = 1, updated_at = ${NOW}
 WHERE email = ${e} AND id NOT IN (SELECT id FROM profiles WHERE role = 'captain');
${auditUser('user.platform_admin.grant', e, "platform_role = 'admin'")}`;
    }
    case 'revoke-platform-admin': {
      const e = q(target());
      return `UPDATE auth_users SET platform_role = 'user', is_platform_admin = 0, updated_at = ${NOW}
 WHERE email = ${e} AND (SELECT COUNT(*) FROM auth_users WHERE platform_role = 'admin') > 1;
DELETE FROM auth_sessions WHERE impersonated_by = (SELECT id FROM auth_users WHERE email = ${e} AND platform_role = 'user');
${auditUser('user.platform_admin.revoke', e, "platform_role = 'user'")}`;
    }
    case 'signup-mode': {
      const mode = target();
      return `INSERT INTO platform_settings (key, value, updated_by, updated_at) VALUES ('signup_mode', '"${mode}"', NULL, ${NOW})
  ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
INSERT INTO platform_audit (actor_email, action, target_type, target_id, target_label, detail)
VALUES ('cli', 'setting.update', 'setting', 'signup_mode', 'signup_mode', '{"via":"cf-platform","changes":{"signup_mode":{"to":"${mode}"}}}');`;
    }
    case 'audit': {
      const n = Number(extra ?? 50);
      if (!Number.isInteger(n) || n < 1 || n > 1000) fail('rows must be 1-1000');
      return `SELECT id, at, actor_email, action, target_type, target_label, detail, ip
  FROM platform_audit ORDER BY id DESC LIMIT ${n};`;
    }
    default:
      return fail(cmd ? `unknown command ${cmd}` : 'missing command');
  }
}

function mode(): string {
  const m = arg?.trim().toLowerCase();
  if (m !== 'open' && m !== 'invite' && m !== 'closed') fail('signup-mode needs open, invite or closed');
  return m!;
}

console.log(platformSql(command, command === 'signup-mode' ? mode : email, arg));
