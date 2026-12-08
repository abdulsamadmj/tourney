/**
 * Pure transforms for the Supabase -> D1 migration: encode exported Postgres rows for
 * SQLite, drop dangling foreign keys, rewrite Supabase Storage URLs to R2 media URLs,
 * and render a D1 import file. No I/O; unit-tested in worker/__tests__/transform.test.ts.
 */
import { TABLES, TABLE_ORDER, toIsoTimestamp, type ColumnDef, type TableName } from '../../worker/schema.ts';

export type Row = Record<string, unknown>;
export type Tables = Partial<Record<TableName, Row[]>>;

export interface Warning {
  table: string;
  id?: string;
  message: string;
}

/** Columns holding media URLs that may point at Supabase Storage. */
export const MEDIA_COLUMNS: Partial<Record<TableName, string[]>> = {
  tournaments: ['logo_url', 'banner_url'],
  teams: ['logo_url'],
  players: ['photo_url'],
  profiles: ['avatar_url'],
};

export function sqlLiteral(value: string | number | null): string {
  if (value === null) return 'NULL';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`Non-finite number ${value}`);
    return String(value);
  }
  return `'${value.replace(/'/g, "''")}'`;
}

function asBool(v: unknown): number {
  if (v === true || v === 1 || v === '1' || v === 't' || v === 'true') return 1;
  if (v === false || v === 0 || v === '0' || v === 'f' || v === 'false') return 0;
  throw new Error(`not a boolean: ${String(v)}`);
}

/** Encode one exported value (PostgREST JSON or psql json_agg) for a D1 column. */
export function encodeExported(def: ColumnDef, v: unknown): string | number | null {
  if (v === null || v === undefined) return null;
  switch (def.type) {
    case 'bool':
      return asBool(v);
    case 'int': {
      const n = typeof v === 'number' ? v : Number(v);
      if (!Number.isInteger(n)) throw new Error(`not an integer: ${String(v)}`);
      return n;
    }
    case 'json':
      if (typeof v === 'string') {
        JSON.parse(v); // must already be JSON text
        return v;
      }
      return JSON.stringify(v);
    case 'timestamp':
      return toIsoTimestamp(v);
    case 'date': {
      const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(v));
      if (!m) throw new Error(`not a date: ${String(v)}`);
      return m[1];
    }
    case 'time': {
      const m = /^(\d{2}:\d{2})(:\d{2})?/.exec(String(v));
      if (!m) throw new Error(`not a time: ${String(v)}`);
      return m[1] + (m[2] ?? ':00');
    }
    case 'text':
      return typeof v === 'string' ? v : String(v);
  }
}

/** Keep only real columns of `table` and encode them. Missing columns fall back to DB defaults. */
export function encodeRow(table: TableName, row: Row): Record<string, string | number | null> {
  const out: Record<string, string | number | null> = {};
  for (const [col, def] of Object.entries(TABLES[table])) {
    if (!(col in row)) continue;
    try {
      out[col] = encodeExported(def, row[col]);
    } catch (e) {
      throw new Error(`${table}.${col} (id ${String(row.id)}): ${(e as Error).message}`);
    }
  }
  return out;
}

/**
 * Captains as the old Supabase schema had them (a profiles row with role 'captain', named by
 * teams.captain_user_id) have no place in D1 since migration 0021: a captain is only a player with
 * players.is_captain, and only organisers have a profile (docs/design/CAPTAIN_AS_PLAYER.md). This
 * drops the captain profiles (their auth users are then not migrated: no profile) and the teams'
 * captain_user_id, with one warning each; the organiser makes each captain again from the Players
 * page ("Make captain", which also makes their sign-in link). Player sign-in columns are cleared
 * too (no account comes with them). Returns new tables; mutates nothing.
 */
export function dropLegacyCaptains(tables: Tables, warnings: Warning[]): Tables {
  const out: Tables = { ...tables };
  if (tables.profiles) {
    out.profiles = tables.profiles.filter(p => {
      if (p.role === 'admin' || p.role === undefined) return true;
      warnings.push({ table: 'profiles', id: String(p.id), message: `${String(p.display_name ?? '')}: a captain account (role ${String(p.role)}) is not migrated; make the captain on the Players page` });
      return false;
    });
  }
  if (tables.teams) {
    out.teams = tables.teams.map(({ captain_user_id, captain_player_id: _derived, ...t }) => {
      if (captain_user_id) warnings.push({ table: 'teams', id: String(t.id), message: `captain_user_id ${String(captain_user_id)} dropped; make the captain on the Players page` });
      return t;
    });
  }
  if (tables.players) out.players = tables.players.map(({ user_id: _account, ...p }) => ('is_captain' in p ? { ...p, is_captain: false } : p));
  return out;
}

/**
 * Null out (nullable) or drop (required) foreign keys pointing at rows that are not in
 * the export. Tables are processed parents-first, so dropping a parent also drops
 * children that require it. Mutates nothing; returns the cleaned tables.
 */
export function sanitizeForeignKeys(tables: Tables, warnings: Warning[]): Tables {
  const out: Tables = {};
  const ids = new Map<TableName, Set<string>>();
  for (const table of TABLE_ORDER) {
    const rows = tables[table];
    if (!rows) continue;
    // Self references (matches.next_match_id) resolve against the same table.
    ids.set(table, new Set(rows.map(r => String(r.id))));
    const kept: Row[] = [];
    for (const original of rows) {
      const row = { ...original };
      let keep = true;
      for (const [col, def] of Object.entries(TABLES[table])) {
        if (!def.ref || row[col] === null || row[col] === undefined) continue;
        const target = ids.get(def.ref);
        if (target?.has(String(row[col]))) continue;
        if (def.nullable) {
          warnings.push({ table, id: String(row.id), message: `${col} -> missing ${def.ref} ${String(row[col])}; set to NULL` });
          row[col] = null;
        } else {
          warnings.push({ table, id: String(row.id), message: `${col} -> missing ${def.ref} ${String(row[col])}; row dropped` });
          keep = false;
          break;
        }
      }
      if (keep) kept.push(row);
    }
    out[table] = kept;
    ids.set(table, new Set(kept.map(r => String(r.id))));
  }
  return out;
}

export interface StorageRef {
  bucket: string;
  path: string;
  /** R2 object key: <bucket>/<path> */
  key: string;
}

/**
 * Map a Supabase Storage URL (public, authenticated or image-render form) to the R2 media
 * URL `${mediaBase}/<bucket>/<path>`. Returns null for anything else (Unsplash, etc.).
 */
export function rewriteStorageUrl(url: string, supabaseUrl: string | undefined, mediaBase: string): { url: string; ref: StorageRef } | null {
  const m = /\/storage\/v1\/(?:object|render\/image)\/(?:public|authenticated)\/([^/?#]+)\/([^?#]+)/.exec(url);
  if (!m) return null;
  if (supabaseUrl) {
    const host = new URL(supabaseUrl).host;
    try {
      if (new URL(url).host !== host) return null;
    } catch {
      return null;
    }
  }
  const bucket = decodeURIComponent(m[1]);
  const path = m[2].split('/').map(decodeURIComponent).join('/');
  const key = `${bucket}/${path}`;
  const base = mediaBase.replace(/\/+$/, '');
  return { url: `${base}/${key.split('/').map(encodeURIComponent).join('/')}`, ref: { bucket, path, key } };
}

/** Rewrite every media URL column in place; returns the storage objects referenced. */
export function rewriteMediaUrls(tables: Tables, supabaseUrl: string | undefined, mediaBase: string): { refs: StorageRef[]; rewritten: number } {
  const refs = new Map<string, StorageRef>();
  let rewritten = 0;
  for (const [table, cols] of Object.entries(MEDIA_COLUMNS) as [TableName, string[]][]) {
    for (const row of tables[table] ?? []) {
      for (const col of cols) {
        const v = row[col];
        if (typeof v !== 'string' || !v) continue;
        const r = rewriteStorageUrl(v, supabaseUrl, mediaBase);
        if (!r) continue;
        row[col] = r.url;
        refs.set(r.ref.key, r.ref);
        rewritten++;
      }
    }
  }
  return { refs: [...refs.values()], rewritten };
}

/**
 * Render a D1 import file (no BEGIN/COMMIT: D1 rejects them in `d1 execute --file`;
 * foreign keys are deferred instead). With `wipe`, rows of the exported tables are
 * deleted first (children first), so the file can be re-applied.
 */
export function buildSql(tables: Tables, opts: { wipe?: boolean; header?: string } = {}): string {
  const lines: string[] = [];
  if (opts.header) lines.push(...opts.header.split('\n').map(l => `-- ${l}`), '');
  lines.push('PRAGMA defer_foreign_keys = true;', '');
  const present = TABLE_ORDER.filter(t => tables[t]);
  if (opts.wipe) {
    for (const t of [...present].reverse()) lines.push(`DELETE FROM ${t};`);
    lines.push('');
  }
  for (const table of present) {
    const rows = tables[table]!;
    lines.push(`-- ${table}: ${rows.length} row(s)`);
    for (const row of rows) {
      const enc = encodeRow(table, row);
      const cols = Object.keys(enc);
      lines.push(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(c => sqlLiteral(enc[c])).join(', ')});`);
    }
    lines.push('');
  }
  return lines.join('\n');
}
