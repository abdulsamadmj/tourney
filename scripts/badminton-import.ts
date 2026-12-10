#!/usr/bin/env node
/**
 * Import a tournament of the old badminton app (a JSON dump of its Prisma tables) into D1 as a
 * badminton tournament (docs/design/BADMINTON.md).
 *
 *   node scripts/badminton-import.ts --dump <file.json> --slug <slug> --name "<name>" --owner-email <email>
 *        [--local (default) | --remote] [--persist-to <dir>] [--db tourney] [--dry-run]
 *
 * The dump: { tournament, categories[], entries[], matches[] } (Category {id, name, type MS/WS/XD/BS..,
 * format LUCKY_LOSER|KNOCKOUT, bestOf, pointsToWin, schedulePlan {slots [{at, court, phase, round}],
 * minutes}}, Entry {id, categoryId, player1, player2, club, seed, phone, phone2}, Match {id,
 * categoryId, round, position, entryAId, entryBId, winnerId, status, court '1'|'2', scheduledAt}).
 *
 * It creates, in one go:
 *   - the tournament (sport 'badminton', public, in progress, the venue and the date of the first
 *     match in India time) with its settings: extra_settings.badminton (the categories with their
 *     rules, format and the planned slots of the rounds not drawn yet; the courts) and
 *     extra_settings.format (a knockout on the courts), and its flow at stage 'knockout';
 *   - the owner: the existing account with --owner-email (sign in once first);
 *   - one team per entry ("Player" or "Player A / Player B", the category, its own colours) with one
 *     player per person (ALL_ROUNDER, pre-registered, phone normalised to +<country><number> or
 *     none, the club in notes) in team_members. An entry named "TBA" is kept only when it plays a
 *     match (with no player row);
 *   - the matches of the dump (round 1): code MS-R1-3, stage from the round's size, court, time,
 *     numbered in time order. A bye (no second entry) is completed, won by its entry, with no
 *     court or time (nobody plays it).
 *
 * Refuses when the slug exists (run it once). The SQL goes to a private temp file (phone numbers
 * are never printed) and runs in chunks; if a chunk fails the tournament is deleted again (its rows
 * go with it: ON DELETE CASCADE). --dry-run reads no database and prints only the counts.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { normalizePhone } from '../src/lib/phone.ts';
import { defaultCap, type BadmintonCategory, type BadmintonSettings, type CategoryKind } from '../src/lib/sport/badminton.ts';
import { matchCode, stageForRound } from '../src/lib/sport/luckyLoser.ts';

// ---------------------------------------------------------------- the dump

interface DumpCategory {
  id: string;
  name: string;
  type: string;
  format?: string | null;
  bestOf?: number | null;
  pointsToWin?: number | null;
  schedulePlan?: unknown;
}
interface DumpEntry {
  id: string;
  categoryId: string;
  player1: string | null;
  player2?: string | null;
  club?: string | null;
  seed?: number | null;
  phone?: string | null;
  phone2?: string | null;
}
interface DumpMatch {
  id: string;
  categoryId: string;
  round: number;
  position: number;
  entryAId: string | null;
  entryBId: string | null;
  winnerId?: string | null;
  status?: string | null;
  court?: string | number | null;
  scheduledAt?: string | null;
}
export interface Dump {
  tournament: { name?: string; venue?: string | null; courts?: number | null };
  categories: DumpCategory[];
  entries: DumpEntry[];
  matches: DumpMatch[];
}

// ---------------------------------------------------------------- pure: the import plan

/** India: the venue's offset from UTC (minutes). */
const IST_MIN = 330;
const DOUBLES = new Set(['XD', 'MD', 'WD', 'BD', 'GD']);
const KINDS = new Set<CategoryKind>(['MS', 'WS', 'MD', 'WD', 'XD', 'BS', 'GS', 'BD', 'GD', 'OPEN']);

const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
const v = (x: string | number | null | undefined) => (x == null ? 'NULL' : typeof x === 'number' ? String(x) : q(x));
const slugify = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)+/g, '')
    .slice(0, 50) || 'entry';
const clean = (s: string | null | undefined) => String(s ?? '').replace(/\s+/g, ' ').trim();
const local = (iso: string) => new Date(Date.parse(iso) + IST_MIN * 60_000).toISOString();
const courtName = (c: string | number | null | undefined) => {
  const n = String(c ?? '').trim();
  return !n ? null : /^\d+$/.test(n) ? `Court ${n}` : n;
};

/** Distinct, pleasant colours: hues a golden angle apart, a mid tone and its deep shade. */
function hsl(h: number, s: number, l: number): string {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    const c = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(c * 255)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}
export const entryColours = (i: number) => {
  const h = (i * 137.508 + 210) % 360;
  return { primary: hsl(h, 0.66, [0.47, 0.42, 0.52][i % 3]), secondary: hsl(h, 0.55, 0.2) };
};

function slotsOf(plan: unknown): { at: string; court: string; round: number }[] {
  let p = plan;
  if (typeof p === 'string') {
    try {
      p = JSON.parse(p);
    } catch {
      p = null;
    }
  }
  const slots = p && typeof p === 'object' && Array.isArray((p as { slots?: unknown }).slots) ? ((p as { slots: unknown[] }).slots as Record<string, unknown>[]) : [];
  return slots
    .filter(s => s && typeof s.at === 'string' && Number.isFinite(Date.parse(s.at as string)) && Number(s.round) >= 1)
    .map(s => ({ at: new Date(s.at as string).toISOString(), court: courtName(s.court as string) ?? 'Court 1', round: Number(s.round) }));
}

function minutesOf(plan: unknown): number | null {
  let p = plan;
  if (typeof p === 'string') {
    try {
      p = JSON.parse(p);
    } catch {
      return null;
    }
  }
  const m = p && typeof p === 'object' ? Number((p as { minutes?: unknown }).minutes) : NaN;
  return Number.isFinite(m) && m > 0 ? Math.round(m) : null;
}

export interface ImportPlan {
  tournamentId: string;
  /** Statements in order (tournament first). */
  statements: string[];
  counts: { categories: number; teams: number; players: number; phones: number; team_members: number; matches: number; byes: number; skipped_entries: number };
  date: string | null;
}

export function planImport(
  dump: Dump,
  o: { slug: string; name: string; ownerId: string; now?: string; uuid?: () => string },
): ImportPlan {
  const uuid = o.uuid ?? (() => crypto.randomUUID());
  const now = o.now ?? new Date().toISOString();
  const tournamentId = uuid();
  const out: string[] = [];

  // Categories: the type code as id (deduplicated), in the dump's order.
  const catId = new Map<string, string>();
  const categories: BadmintonCategory[] = [];
  const nCourts = Math.max(1, Math.min(8, Number(dump.tournament?.courts) || 2));
  const courts = Array.from({ length: nCourts }, (_, i) => `Court ${i + 1}`);
  let minutes: number | null = null;
  dump.categories.forEach((c, i) => {
    const code = (clean(c.type).toUpperCase().replace(/[^A-Z0-9]/g, '') || 'CAT').slice(0, 8);
    let id = code;
    for (let n = 2; [...catId.values()].includes(id); n++) id = `${code}${n}`;
    catId.set(c.id, id);
    const ptw = Number(c.pointsToWin) || 21;
    const slots: Record<string, { at: string; court: string }[]> = {};
    for (const s of slotsOf(c.schedulePlan).sort((a, b) => a.round - b.round || a.at.localeCompare(b.at) || a.court.localeCompare(b.court))) {
      (slots[String(s.round)] ??= []).push({ at: s.at, court: s.court });
      if (!courts.includes(s.court)) courts.push(s.court);
    }
    minutes ??= minutesOf(c.schedulePlan);
    categories.push({
      id,
      name: clean(c.name) || id,
      kind: KINDS.has(code as CategoryKind) ? (code as CategoryKind) : 'OPEN',
      doubles: DOUBLES.has(code),
      rules: { best_of: Number(c.bestOf) || 1, points_to_win: ptw, cap: defaultCap(ptw) },
      format: String(c.format).toUpperCase() === 'KNOCKOUT' ? 'knockout' : 'lucky_loser',
      ...(Object.keys(slots).length ? { slots } : {}),
      order: i,
    });
  });
  for (const m of dump.matches) {
    const c = courtName(m.court);
    if (c && !courts.includes(c)) courts.push(c);
  }

  // Entries: one team each; "TBA" only when it plays.
  const inMatch = new Set(dump.matches.flatMap(m => [m.entryAId, m.entryBId]).filter(Boolean) as string[]);
  const isTba = (e: DumpEntry) => /^tba$/i.test(clean(e.player1)) && !clean(e.player2);
  const entries = dump.entries.filter(e => catId.has(e.categoryId) && (inMatch.has(e.id) || (!isTba(e) && clean(e.player1))));
  const teamId = new Map<string, string>();
  const names = new Set<string>();
  const slugs = new Set<string>();
  let players = 0;
  let phones = 0;
  entries.forEach((e, i) => {
    const cat = catId.get(e.categoryId)!;
    const people = isTba(e) ? [] : [clean(e.player1), clean(e.player2)].filter(Boolean);
    let name = isTba(e) ? 'TBA' : people.join(' / ') || 'TBA';
    // Names are unique in a tournament: the same player in two singles events gets the category.
    if (names.has(name.toLowerCase())) name = `${name} (${cat})`;
    for (let n = 2; names.has(name.toLowerCase()); n++) name = `${name.replace(/ #\d+$/, '')} #${n}`;
    names.add(name.toLowerCase());
    let slug = slugify(name);
    if (slugs.has(slug)) slug = `${slug}-${cat.toLowerCase()}`;
    for (let n = 2; slugs.has(slug); n++) slug = `${slug.replace(/-\d+$/, '')}-${n}`;
    slugs.add(slug);
    const id = uuid();
    teamId.set(e.id, id);
    const col = entryColours(i);
    out.push(
      `INSERT INTO teams (id, tournament_id, name, slug, primary_color, secondary_color, status, category, created_at, updated_at) VALUES (${q(id)}, ${q(tournamentId)}, ${q(name)}, ${q(slug)}, ${q(col.primary)}, ${q(col.secondary)}, 'active', ${q(cat)}, ${q(now)}, ${q(now)});`,
    );
    people.forEach((person, k) => {
      const raw = k === 0 ? e.phone : e.phone2;
      const p = normalizePhone(raw == null ? null : String(raw));
      const phone = p.ok ? p.value : null;
      if (phone) phones++;
      const pid = uuid();
      players++;
      out.push(
        `INSERT INTO players (id, tournament_id, full_name, position, registration_status, notes, phone, created_at, updated_at) VALUES (${q(pid)}, ${q(tournamentId)}, ${q(person)}, 'ALL_ROUNDER', 'pre_registered', ${v(clean(e.club) || null)}, ${v(phone)}, ${q(now)}, ${q(now)});`,
        `INSERT INTO team_members (id, tournament_id, team_id, player_id, assignment_type, acquisition_price, assigned_at) VALUES (${q(uuid())}, ${q(tournamentId)}, ${q(id)}, ${q(pid)}, 'pre_registered', 0, ${q(now)});`,
      );
    });
  });

  // Matches: timed ones by time (then court, then category order), byes after them.
  const catOrder = (m: DumpMatch) => dump.categories.findIndex(c => c.id === m.categoryId);
  const perRound = new Map<string, number>();
  for (const m of dump.matches) perRound.set(`${m.categoryId}|${m.round}`, (perRound.get(`${m.categoryId}|${m.round}`) ?? 0) + 1);
  const isBye = (m: DumpMatch) => !!m.entryAId !== !!m.entryBId;
  const at = (m: DumpMatch) => (!isBye(m) && m.scheduledAt && Number.isFinite(Date.parse(m.scheduledAt)) ? new Date(m.scheduledAt).toISOString() : null);
  const ordered = dump.matches
    .filter(m => catId.has(m.categoryId))
    .sort((a, b) => {
      const ta = at(a);
      const tb = at(b);
      if (!!ta !== !!tb) return ta ? -1 : 1;
      return (ta ?? '').localeCompare(tb ?? '') || String(a.court ?? '').localeCompare(String(b.court ?? '')) || catOrder(a) - catOrder(b) || a.round - b.round || a.position - b.position;
    });
  let byes = 0;
  ordered.forEach((m, i) => {
    const cat = catId.get(m.categoryId)!;
    const home = m.entryAId ? (teamId.get(m.entryAId) ?? null) : null;
    const away = m.entryBId ? (teamId.get(m.entryBId) ?? null) : null;
    const bye = isBye(m);
    const lone = home ?? away;
    if (bye) byes++;
    const cols: Record<string, string | number | null> = {
      id: uuid(),
      tournament_id: tournamentId,
      home_team_id: bye ? lone : home,
      away_team_id: bye ? null : away,
      stage: stageForRound(perRound.get(`${m.categoryId}|${m.round}`) ?? 1),
      match_number: i + 1,
      scheduled_at: at(m),
      status: bye ? 'completed' : 'scheduled',
      venue: bye ? null : courtName(m.court),
      home_score: 0,
      away_score: 0,
      winner_team_id: bye ? lone : null,
      is_knockout: 1,
      completed_at: bye ? now : null,
      code: matchCode(cat, m.round, m.position),
      round: m.round,
      category: cat,
      created_at: now,
      updated_at: now,
    };
    out.push(`INSERT INTO matches (${Object.keys(cols).join(', ')}) VALUES (${Object.values(cols).map(v).join(', ')});`);
  });

  // The tournament itself (first), its settings, flow and owner.
  const times = ordered.map(at).filter((x): x is string => !!x).sort();
  const first = times[0] ?? null;
  // The day ends after the last planned slot (later rounds) or the last match.
  const last = [...times, ...categories.flatMap(c => Object.values(c.slots ?? {}).flat().map(s => s.at))].sort().at(-1) ?? null;
  const date = first ? local(first).slice(0, 10) : null;
  const slotMinutes = minutes ?? 15;
  const endTime = last ? local(new Date(Date.parse(last) + slotMinutes * 60_000).toISOString()).slice(11, 16) + ':00' : null;
  const badminton: BadmintonSettings = { categories, courts };
  const extra = {
    badminton,
    format: {
      type: 'knockout',
      thirdPlace: false,
      schedule: { pitches: courts.length, pitchNames: courts, matchMinutes: slotMinutes, breakMinutes: 0, utcOffsetMinutes: IST_MIN, ...(first ? { start: local(first).slice(0, 16) } : {}) },
    },
  };
  const head = [
    `INSERT INTO tournaments (id, name, slug, venue_name, venue_address, tournament_date, start_time, end_time, status, is_public, sport, created_at, updated_at) VALUES (${q(tournamentId)}, ${q(o.name)}, ${q(o.slug)}, ${v(clean(dump.tournament?.venue) || null)}, NULL, ${v(date)}, ${v(first ? local(first).slice(11, 16) + ':00' : null)}, ${v(endTime)}, 'in_progress', 1, 'badminton', ${q(now)}, ${q(now)});`,
    `INSERT INTO tournament_settings (id, tournament_id, max_teams, format, match_duration_minutes, half_duration_minutes, break_duration_minutes, default_time_between_matches_minutes, extra_settings, created_at, updated_at) VALUES (${q(uuid())}, ${q(tournamentId)}, ${Math.min(32, Math.max(2, entries.length))}, 'straight_knockout', ${slotMinutes}, ${Math.max(1, Math.round(slotMinutes / 2))}, 0, 0, ${q(JSON.stringify(extra))}, ${q(now)}, ${q(now)});`,
    `INSERT INTO tournament_flow (tournament_id, stage, updated_at) VALUES (${q(tournamentId)}, 'knockout', ${q(now)});`,
    `INSERT INTO tournament_members (tournament_id, user_id, role, created_at) VALUES (${q(tournamentId)}, ${q(o.ownerId)}, 'owner', ${q(now)});`,
  ];
  return {
    tournamentId,
    statements: [...head, ...out],
    counts: {
      categories: categories.length,
      teams: entries.length,
      players,
      phones,
      team_members: players,
      matches: ordered.length,
      byes,
      skipped_entries: dump.entries.length - entries.length,
    },
    date,
  };
}

// ---------------------------------------------------------------- CLI

const argv = process.argv.slice(2);
const flag = (n: string) => argv.includes(`--${n}`);
const opt = (n: string) => {
  const i = argv.indexOf(`--${n}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : undefined;
};
const fail = (m: string): never => {
  console.error(`error: ${m}`);
  process.exit(1);
};
/** Anything that looks like a phone number, hidden (wrangler may quote a failing statement). */
const redact = (s: string) => s.replace(/\+?\d[\d\s-]{7,}\d/g, '<redacted>');

function main() {
  const dumpPath = opt('dump') ?? fail('--dump <file.json> is required');
  const slug = opt('slug') ?? fail('--slug is required');
  if (!/^[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){1,38}[a-z0-9]$/.test(slug)) fail('--slug: 3-40 lowercase letters, digits and single hyphens');
  const name = opt('name')?.trim() || fail('--name is required');
  const email = opt('owner-email')?.trim().toLowerCase() ?? fail('--owner-email is required');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail('invalid --owner-email');
  const remote = flag('remote');
  const target = remote ? '--remote' : '--local';
  const db = opt('db') ?? 'tourney';
  const persistTo = opt('persist-to');
  const localState = !remote && persistTo ? ['--persist-to', persistTo] : [];
  const dry = flag('dry-run');

  let dump: Dump;
  try {
    dump = JSON.parse(readFileSync(dumpPath, 'utf8')) as Dump;
  } catch (e) {
    return fail(`cannot read ${dumpPath}: ${(e as Error).message}`);
  }
  if (!Array.isArray(dump?.categories) || !Array.isArray(dump.entries) || !Array.isArray(dump.matches)) fail('the dump needs categories[], entries[] and matches[]');

  // wrangler through node (no npx / .cmd shims: the same on Windows).
  const wrangler = join(dirname(createRequire(import.meta.url).resolve('wrangler/package.json')), 'bin', 'wrangler.js');
  const run = (args: string[], capture: boolean) => {
    try {
      return execFileSync(process.execPath, [wrangler, 'd1', 'execute', db, target, ...localState, ...args], {
        encoding: 'utf8',
        stdio: ['ignore', capture ? 'pipe' : 'ignore', 'pipe'],
        maxBuffer: 1 << 26,
      });
    } catch (e) {
      const err = e as { stderr?: string; stdout?: string };
      throw new Error(redact(String(err.stderr || err.stdout || e)).slice(-2000));
    }
  };
  const d1 = <T>(sql: string): T[] => {
    const out = run(['--json', '--command', sql], true);
    return (JSON.parse(out.slice(out.indexOf('['))) as { results: T[] }[])[0]?.results ?? [];
  };

  let ownerId = '00000000-0000-4000-8000-000000000000';
  if (!dry) {
    if (d1<{ id: string }>(`SELECT id FROM tournaments WHERE slug = ${q(slug)}`).length) fail(`a tournament with slug "${slug}" exists already (the import runs once)`);
    ownerId = d1<{ id: string }>(`SELECT id FROM auth_users WHERE email = ${q(email)}`)[0]?.id ?? fail(`no account with email ${email}: sign in once first (or node scripts/cf-create-user.ts)`);
  }
  const plan = planImport(dump, { slug, name, ownerId });
  const c = plan.counts;
  console.log(
    `${dry ? '[dry run] would create' : 'Creating'} "${name}" (${slug}, ${plan.date ?? 'no date'}) in ${target.slice(2)} D1 "${db}": ` +
      `${c.categories} categories, ${c.teams} entries, ${c.players} players (${c.phones} with a phone), ${c.matches} matches (${c.byes} byes)` +
      `${c.skipped_entries ? `; ${c.skipped_entries} entries skipped (TBA, no match, or no category)` : ''}; ${plan.statements.length} statements.`,
  );
  if (dry) return;

  const dir = mkdtempSync(join(tmpdir(), 'tf-badminton-'));
  const CHUNK = 60;
  try {
    for (let i = 0; i < plan.statements.length; i += CHUNK) {
      const file = join(dir, `import-${i / CHUNK}.sql`);
      writeFileSync(file, plan.statements.slice(i, i + CHUNK).join('\n') + '\n', { mode: 0o600 });
      try {
        run(['--yes', '--file', file], false);
      } catch (e) {
        console.error(`error: chunk ${i / CHUNK + 1} failed: ${(e as Error).message}`);
        // Our own new tournament only (its id was made here): everything under it cascades.
        try {
          run(['--command', `DELETE FROM tournaments WHERE id = ${q(plan.tournamentId)}`], false);
          console.error('Anything written was deleted again; fix the problem and run it again.');
        } catch {
          console.error(`Could not delete the partial import: delete tournament ${plan.tournamentId} (slug ${slug}) by hand.`);
        }
        process.exit(1);
      }
      rmSync(file, { force: true });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const [got] = d1<Record<string, number>>(
    `SELECT (SELECT COUNT(*) FROM teams WHERE tournament_id = ${q(plan.tournamentId)}) AS teams,
            (SELECT COUNT(*) FROM players WHERE tournament_id = ${q(plan.tournamentId)}) AS players,
            (SELECT COUNT(*) FROM team_members WHERE tournament_id = ${q(plan.tournamentId)}) AS team_members,
            (SELECT COUNT(*) FROM matches WHERE tournament_id = ${q(plan.tournamentId)}) AS matches`,
  );
  console.log(`Done: tournament ${plan.tournamentId}: ${got.teams} entries, ${got.players} players, ${got.team_members} squad rows, ${got.matches} matches.`);
}

// Run as a script (not when a test imports planImport).
if (process.argv[1] && /badminton-import\.ts$/.test(process.argv[1].replace(/\\/g, '/'))) main();
