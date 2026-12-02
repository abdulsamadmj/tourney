/**
 * Migration chain 0001 -> 0005 on local D1 (docs/design/MULTI_TENANT.md sections 2.2 and 9.2):
 * a fresh database, and one seeded like production (0001-0004 applied by hand, one tournament,
 * one admin, Sim teams with captains) that then gets 0005 through `wrangler d1 migrations apply`.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { BACKFILL_CHECKS, MIGRATIONS, applyByHand, execFile, migrate, prodSeedSql, query } from '../lib/db.ts';

const ownBase = !process.env.E2E_TMP;
const base = process.env.E2E_TMP ?? mkdtempSync(join(tmpdir(), 'tourney-mig-'));
const dirs: string[] = ownBase ? [base] : [];
const fresh = () => {
  const d = mkdtempSync(join(base, 'mig-'));
  dirs.unshift(d);
  return d;
};
after(() => dirs.forEach(d => rmSync(d, { recursive: true, force: true })));

const NEW_TABLES = ['tournament_members', 'member_invites', 'rate_events', 'email_tokens'];

describe('migration chain', () => {
  it('applies 0001-0005 to a fresh local D1', () => {
    const dir = fresh();
    const persist = join(dir, 'state');
    const output = migrate(persist);
    for (const m of MIGRATIONS) assert.match(output, new RegExp(m.replace('.', '\\.')), `${m} applied`);
    const applied = query<{ name: string }>(persist, 'SELECT name FROM d1_migrations ORDER BY id').map(r => r.name);
    assert.deepEqual(applied, MIGRATIONS);

    const tables = query<{ name: string }>(persist, `SELECT name FROM sqlite_master WHERE type = 'table'`).map(r => r.name);
    for (const t of NEW_TABLES) assert.ok(tables.includes(t), `table ${t}`);
    const cols = (table: string) => query<{ name: string }>(persist, `PRAGMA table_info(${table})`).map(r => r.name);
    assert.ok(cols('auth_users').includes('is_platform_admin'));
    assert.ok(cols('auth_users').includes('email_verified_at'));
    assert.ok(cols('profiles').includes('tournament_id'));
    assert.ok(cols('tournaments').includes('media_bytes'));
    assert.ok(cols('tournaments').includes('media_count'));

    // 0004 seeds the one empty tournament; with no admin yet there is nobody to own it.
    assert.deepEqual(query(persist, 'SELECT slug FROM tournaments'), [{ slug: 'tourney-cup-2026' }]);
    assert.deepEqual(query(persist, 'SELECT COUNT(*) AS n FROM tournament_members'), [{ n: 0 }]);
    assert.match(migrate(persist), /No migrations to apply/i, 'a second apply is a no-op');
  });

  it('applies 0005 to a D1 seeded like production, with the section 9.2 backfill checks', async () => {
    const dir = fresh();
    const persist = join(dir, 'state');
    applyByHand(persist, dir, '0004_fresh_start.sql');
    const { sql, seed } = await prodSeedSql();
    const file = join(dir, 'seed.sql');
    writeFileSync(file, sql);
    execFile(persist, file);

    const counts = `SELECT (SELECT COUNT(*) FROM tournaments) t, (SELECT COUNT(*) FROM profiles WHERE role = 'admin') a,
                           (SELECT COUNT(*) FROM profiles WHERE role = 'captain') c, (SELECT COUNT(*) FROM teams) tm,
                           (SELECT COUNT(*) FROM players) p, (SELECT COUNT(*) FROM bids) b`;
    const before = query(persist, counts);
    assert.deepEqual(before, [{ t: 1, a: 1, c: 2, tm: 2, p: 8, b: 0 }]);

    const output = migrate(persist);
    assert.match(output, /0005_multi_tenant\.sql/);
    assert.doesNotMatch(output, /0001_schema\.sql/, '0001-0004 were recorded, so only 0005 runs');
    assert.deepEqual(query(persist, counts), before, 'row counts unchanged');

    for (const check of BACKFILL_CHECKS) {
      const rows = query(persist, check.sql);
      assert.ok(check.expect(rows), `${check.name}: ${JSON.stringify(rows)}`);
    }
    // The admin owns the tournament and is the platform admin; captains keep their emails.
    assert.deepEqual(
      query(persist, `SELECT u.email, m.role, u.is_platform_admin AS pa, u.email_verified_at IS NOT NULL AS verified
                        FROM tournament_members m JOIN auth_users u ON u.id = m.user_id`),
      [{ email: seed.admin.email, role: 'owner', pa: 1, verified: 1 }],
    );
    assert.deepEqual(
      query(persist, `SELECT p.email, t.slug FROM profiles p JOIN tournaments t ON t.id = p.tournament_id WHERE p.role = 'captain' ORDER BY p.email`),
      [
        { email: 'captain1@sim.tourney.app', slug: seed.slug },
        { email: 'captain2@sim.tourney.app', slug: seed.slug },
      ],
    );
    assert.match(migrate(persist), /No migrations to apply/i);
  });
});
