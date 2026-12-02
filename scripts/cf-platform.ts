#!/usr/bin/env node
/**
 * Platform operator SQL (abuse handling, docs/design/MULTI_TENANT.md section 6.3). Prints the SQL
 * and runs nothing: paste it into the D1 console, send it through the Cloudflare API
 * (POST /accounts/<account>/d1/database/<db>/query), or hand it to wrangler:
 *
 *   node scripts/cf-platform.ts list                      # organiser accounts, tournaments owned, flags
 *   node scripts/cf-platform.ts tournaments               # every tournament with its owner and size
 *   node scripts/cf-platform.ts disable <email>           # block sign-in and end every session now
 *   node scripts/cf-platform.ts enable <email>
 *   node scripts/cf-platform.ts make-platform-admin <email>
 *
 *   npx wrangler d1 execute tourney --remote --command "$(node scripts/cf-platform.ts disable spam@x.io)"
 *
 * A disabled account cannot sign in, its sessions end on the next request, and its tournaments
 * stay (delete them from the app as the platform admin, who acts as owner everywhere).
 */
const [command, arg] = process.argv.slice(2);
const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
const fail = (m: string): never => {
  console.error(`error: ${m}`);
  console.error('usage: node scripts/cf-platform.ts list | tournaments | disable <email> | enable <email> | make-platform-admin <email>');
  process.exit(1);
};

function email(): string {
  const e = arg?.trim().toLowerCase() ?? fail(`${command} needs an email`);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) fail(`invalid email ${e}`);
  return e;
}

function platformSql(cmd: string | undefined, target: () => string): string {
  switch (cmd) {
    case 'list':
      return `SELECT u.email, p.display_name, p.role, u.is_platform_admin AS platform_admin, u.disabled,
       u.created_at, u.last_sign_in_at,
       (SELECT COUNT(*) FROM tournament_members m WHERE m.user_id = u.id AND m.role = 'owner') AS owns,
       (SELECT COUNT(*) FROM tournament_members m WHERE m.user_id = u.id AND m.role = 'admin') AS co_admin_of
  FROM auth_users u JOIN profiles p ON p.id = u.id
 WHERE p.role = 'admin'
 ORDER BY u.created_at DESC;`;
    case 'tournaments':
      return `SELECT t.slug, t.name, t.is_public, t.status, t.created_at, u.email AS owner,
       (SELECT COUNT(*) FROM teams WHERE tournament_id = t.id) AS teams,
       (SELECT COUNT(*) FROM players WHERE tournament_id = t.id) AS players,
       t.media_bytes, (SELECT status FROM auctions WHERE tournament_id = t.id) AS auction
  FROM tournaments t
  LEFT JOIN tournament_members m ON m.tournament_id = t.id AND m.role = 'owner'
  LEFT JOIN auth_users u ON u.id = m.user_id
 ORDER BY t.created_at DESC;`;
    case 'disable': {
      const e = q(target());
      return `UPDATE auth_users SET disabled = 1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE email = ${e};
DELETE FROM sessions WHERE user_id = (SELECT id FROM auth_users WHERE email = ${e});`;
    }
    case 'enable':
      return `UPDATE auth_users SET disabled = 0, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE email = ${q(target())};`;
    case 'make-platform-admin':
      return `UPDATE auth_users SET is_platform_admin = 1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
 WHERE email = ${q(target())} AND id IN (SELECT id FROM profiles WHERE role = 'admin');`;
    default:
      return fail(cmd ? `unknown command ${cmd}` : 'missing command');
  }
}

console.log(platformSql(command, email));
