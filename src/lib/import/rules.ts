/**
 * Column rules for the admin CSV imports (teams.csv, players.csv). Pure functions, shared
 * by the browser (validation preview) and the Worker (which re-checks every row against
 * the live database before its all-or-nothing D1 batch). Documented in
 * docs/cloudflare/BULK_IMPORT.md; keep the two in step.
 */
import type { CsvRecord } from './csv';
import { normalizePhone } from '../phone';
import type { SportFeatures } from '../sport/sport';

export const MAX_IMPORT_ROWS = 500;
export const POSITIONS = ['GK', 'DEF', 'MID', 'FWD', 'ALL_ROUNDER'] as const;
export type ImportPosition = (typeof POSITIONS)[number];
export const REGISTRATION_STATUSES = ['auction_pool', 'pre_registered'] as const;
export type ImportRegistration = (typeof REGISTRATION_STATUSES)[number];

export const TEAM_COLUMNS = {
  required: ['name', 'primary_color', 'secondary_color'],
  optional: ['short_code', 'captain_name', 'captain_email'],
} as const;

export const PLAYER_COLUMNS = {
  required: ['full_name', 'position'],
  optional: ['nickname', 'player_number', 'rating', 'registration_status', 'team', 'photo_url', 'notes', 'starting_bid', 'phone'],
} as const;

/** players.csv columns of a sport: without squads (badminton) position is optional. */
export const playerColumnsFor = (features?: Pick<SportFeatures, 'squads'>): { required: readonly string[]; optional: readonly string[] } =>
  features?.squads === false ? { required: ['full_name'], optional: ['position', ...PLAYER_COLUMNS.optional] } : PLAYER_COLUMNS;

export interface RowIssue {
  /** 1-based line in the CSV file (1 is the header). */
  line: number;
  field?: string;
  message: string;
}

export interface ImportCheck<T> {
  rows: T[];
  /** Row problems: nothing is imported while there is any. */
  errors: RowIssue[];
  /** Worth a look, but not blocking. */
  warnings: RowIssue[];
}

export interface TeamImportRow {
  line: number;
  name: string;
  slug: string;
  primary_color: string;
  secondary_color: string;
  captain_name: string | null;
  captain_email: string | null;
}

export interface PlayerImportRow {
  line: number;
  full_name: string;
  nickname: string | null;
  position: ImportPosition;
  player_number: number | null;
  rating: number;
  registration_status: ImportRegistration;
  /** Resolved team id (pre_registered with a team only). */
  team_id: string | null;
  photo_url: string | null;
  notes: string | null;
  /** Auction pool only; null means the tournament's min_starting_bid. */
  starting_bid: number | null;
  /** Normalised (src/lib/phone.ts: +<country><number>), or null. Private: admins and the player's captain only. */
  phone: string | null;
}

export const slugify = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)+/g, '') || 'team';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const key = (s: string) => s.trim().toLowerCase();

/** #rgb or #rrggbb (the # is optional) -> lowercase #rrggbb, else null. */
export function normalizeColor(raw: string): string | null {
  let h = raw.trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(h)) h = h.split('').map(c => c + c).join('');
  return /^[0-9a-f]{6}$/i.test(h) ? `#${h.toLowerCase()}` : null;
}

/** "Mid", "all rounder", "All-Rounder" -> MID / ALL_ROUNDER. */
export function normalizePosition(raw: string): ImportPosition | null {
  const p = raw.trim().toUpperCase().replace(/[\s-]+/g, '_');
  return (POSITIONS as readonly string[]).includes(p) ? (p as ImportPosition) : null;
}

function headerIssues(headers: string[], cols: { required: readonly string[]; optional: readonly string[] }): { errors: RowIssue[]; warnings: RowIssue[] } {
  const errors: RowIssue[] = [];
  const warnings: RowIssue[] = [];
  for (const r of cols.required) if (!headers.includes(r)) errors.push({ line: 1, field: r, message: `Missing required column "${r}"` });
  const known = new Set<string>([...cols.required, ...cols.optional]);
  for (const h of headers) if (h && !known.has(h)) warnings.push({ line: 1, field: h, message: `Unknown column "${h}" is ignored` });
  const seen = new Set<string>();
  for (const h of headers) {
    if (h && seen.has(h)) errors.push({ line: 1, field: h, message: `Column "${h}" appears twice` });
    seen.add(h);
  }
  return { errors, warnings };
}

function optionalText(v: string | undefined, max: number, field: string, line: number, errors: RowIssue[]): string | null {
  const s = (v ?? '').trim();
  if (!s) return null;
  if (s.length > max) {
    errors.push({ line, field, message: `${field} is longer than ${max} characters` });
    return null;
  }
  return s;
}

function optionalInt(v: string | undefined, min: number, max: number, field: string, line: number, errors: RowIssue[]): number | null {
  const s = (v ?? '').trim();
  if (!s) return null;
  if (!/^-?\d+$/.test(s)) {
    errors.push({ line, field, message: `${field} must be a whole number` });
    return null;
  }
  const n = Number(s);
  if (n < min || n > max) {
    errors.push({ line, field, message: `${field} must be between ${min} and ${max}` });
    return null;
  }
  return n;
}

function checkRowCount(records: CsvRecord[], errors: RowIssue[]) {
  if (!records.length) errors.push({ line: 1, message: 'No data rows below the header' });
  if (records.length > MAX_IMPORT_ROWS) errors.push({ line: 1, message: `At most ${MAX_IMPORT_ROWS} rows per import (found ${records.length})` });
}

export interface TeamCheckContext {
  /** Teams already in the tournament. */
  existing: Array<{ name: string; slug: string }>;
  /** Emails that already have an account (server side; the browser may not know them). */
  existingEmails?: string[];
  maxTeams?: number;
}

/** Validate teams.csv records. */
export function checkTeams(headers: string[], records: CsvRecord[], ctx: TeamCheckContext): ImportCheck<TeamImportRow> {
  const { errors, warnings } = headerIssues(headers, TEAM_COLUMNS);
  checkRowCount(records, errors);
  if (errors.length) return { rows: [], errors, warnings };

  const names = new Set(ctx.existing.map(t => key(t.name)));
  const slugs = new Set(ctx.existing.map(t => key(t.slug)));
  const emails = new Set((ctx.existingEmails ?? []).map(key));
  const rows: TeamImportRow[] = [];
  for (const { line, values: v } of records) {
    const before = errors.length;
    const name = (v.name ?? '').trim();
    if (!name) errors.push({ line, field: 'name', message: 'name is required' });
    else if (name.length > 80) errors.push({ line, field: 'name', message: 'name is longer than 80 characters' });
    else if (names.has(key(name))) errors.push({ line, field: 'name', message: `A team called "${name}" already exists` });

    const code = (v.short_code ?? '').trim();
    let slug = slugify(name);
    if (code) {
      if (!/^[A-Za-z0-9][A-Za-z0-9-]{0,39}$/.test(code)) {
        errors.push({ line, field: 'short_code', message: 'short_code: letters, digits and hyphens, up to 40' });
      } else slug = code.toLowerCase();
    }
    if (name && errors.length === before && slugs.has(slug)) {
      errors.push({ line, field: code ? 'short_code' : 'name', message: `Short code "${slug}" is already used by another team` });
    }

    const primary = normalizeColor(v.primary_color ?? '');
    if (!primary) errors.push({ line, field: 'primary_color', message: 'primary_color must be a hex colour like #10b981' });
    const secondary = normalizeColor(v.secondary_color ?? '');
    if (!secondary) errors.push({ line, field: 'secondary_color', message: 'secondary_color must be a hex colour like #064e3b' });

    const captainName = optionalText(v.captain_name, 120, 'captain_name', line, errors);
    const rawEmail = (v.captain_email ?? '').trim().toLowerCase();
    let captainEmail: string | null = null;
    if (rawEmail) {
      if (!EMAIL_RE.test(rawEmail) || rawEmail.length > 254) errors.push({ line, field: 'captain_email', message: 'captain_email is not a valid email address' });
      else if (!captainName) errors.push({ line, field: 'captain_email', message: 'captain_email needs a captain_name' });
      else if (emails.has(rawEmail)) errors.push({ line, field: 'captain_email', message: `${rawEmail} is already a captain in this tournament` });
      else captainEmail = rawEmail;
    }

    if (errors.length === before) {
      names.add(key(name));
      slugs.add(slug);
      if (captainEmail) emails.add(captainEmail);
      rows.push({ line, name, slug, primary_color: primary!, secondary_color: secondary!, captain_name: captainName, captain_email: captainEmail });
    }
  }
  if (ctx.maxTeams && ctx.existing.length + records.length > ctx.maxTeams) {
    warnings.push({
      line: 1,
      message: `This makes ${ctx.existing.length + records.length} teams; Settings allows ${ctx.maxTeams} (max_teams). Raise it in Settings if that is intended.`,
    });
  }
  return { rows: errors.length ? [] : rows, errors, warnings };
}

export interface PlayerCheckContext {
  /** Teams of the tournament, with their current squad size. */
  teams: Array<{ id: string; name: string; slug: string; members: number }>;
  /** Names of players already in the tournament (duplicate warning). */
  existingNames: string[];
  maxSquadSize?: number;
  /**
   * The tournament's sport (src/lib/sport/sport.ts; football when absent). Without squads the
   * position is optional (ALL_ROUNDER, never shown); without an auction players are pre-registered
   * and auction_pool is refused.
   */
  features?: Pick<SportFeatures, 'auction' | 'squads'>;
}

/** Validate players.csv records. */
export function checkPlayers(headers: string[], records: CsvRecord[], ctx: PlayerCheckContext): ImportCheck<PlayerImportRow> {
  const squads = ctx.features?.squads !== false;
  const auction = ctx.features?.auction !== false;
  const { errors, warnings } = headerIssues(headers, playerColumnsFor(ctx.features));
  checkRowCount(records, errors);
  if (errors.length) return { rows: [], errors, warnings };

  const byName = new Map(ctx.teams.map(t => [key(t.name), t]));
  const bySlug = new Map(ctx.teams.map(t => [key(t.slug), t]));
  const squad = new Map(ctx.teams.map(t => [t.id, t.members]));
  const names = new Set(ctx.existingNames.map(key));
  const numbersByTeam = new Map<string, Set<number>>();
  const rows: PlayerImportRow[] = [];

  for (const { line, values: v } of records) {
    const before = errors.length;
    const fullName = (v.full_name ?? '').trim();
    if (!fullName) errors.push({ line, field: 'full_name', message: 'full_name is required' });
    else if (fullName.length > 120) errors.push({ line, field: 'full_name', message: 'full_name is longer than 120 characters' });
    else if (names.has(key(fullName))) warnings.push({ line, field: 'full_name', message: `"${fullName}" appears more than once (photo matching by name needs unique names)` });

    const nickname = optionalText(v.nickname, 60, 'nickname', line, errors);
    const position = !squads && !(v.position ?? '').trim() ? 'ALL_ROUNDER' : normalizePosition(v.position ?? '');
    if (!position) errors.push({ line, field: 'position', message: `position must be one of ${POSITIONS.join(', ')}` });
    const playerNumber = optionalInt(v.player_number, 0, 999, 'player_number', line, errors);
    const rating = optionalInt(v.rating, 40, 99, 'rating', line, errors);

    const rawStatus = (v.registration_status ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
    let status: ImportRegistration = auction ? 'auction_pool' : 'pre_registered';
    if (rawStatus) {
      if (!auction && rawStatus !== 'pre_registered') errors.push({ line, field: 'registration_status', message: 'registration_status must be pre_registered (no auction in this tournament)' });
      else if ((REGISTRATION_STATUSES as readonly string[]).includes(rawStatus)) status = rawStatus as ImportRegistration;
      else errors.push({ line, field: 'registration_status', message: 'registration_status must be auction_pool or pre_registered' });
    }

    const teamRef = (v.team ?? '').trim();
    let teamId: string | null = null;
    if (teamRef) {
      const team = byName.get(key(teamRef)) ?? bySlug.get(key(teamRef));
      if (status !== 'pre_registered') {
        errors.push({ line, field: 'team', message: 'team is only for pre_registered players (auction pool players get a team when sold)' });
      } else if (!team) {
        errors.push({ line, field: 'team', message: `No team called "${teamRef}" (use the team name or its short code; import teams first)` });
      } else {
        teamId = team.id;
        const size = (squad.get(team.id) ?? 0) + 1;
        if (ctx.maxSquadSize && size > ctx.maxSquadSize) {
          errors.push({ line, field: 'team', message: `${team.name} would have ${size} players; max_squad_size is ${ctx.maxSquadSize}` });
        }
      }
    }

    const photo = optionalText(v.photo_url, 500, 'photo_url', line, errors);
    if (photo && !/^(https?:\/\/[^\s]+|\/[^\s]*)$/i.test(photo)) {
      errors.push({ line, field: 'photo_url', message: 'photo_url must be an http(s) URL or a /media/... path' });
    }
    const notes = optionalText(v.notes, 500, 'notes', line, errors);
    const startingBid = optionalInt(v.starting_bid, 1, 1_000_000, 'starting_bid', line, errors);
    if (startingBid !== null && status !== 'auction_pool') {
      errors.push({ line, field: 'starting_bid', message: 'starting_bid is only for auction_pool players' });
    }
    const phone = normalizePhone(v.phone ?? '');
    if (!phone.ok) errors.push({ line, field: 'phone', message: `phone ${phone.error}` });

    if (teamId && playerNumber !== null) {
      const used = numbersByTeam.get(teamId) ?? new Set<number>();
      if (used.has(playerNumber)) warnings.push({ line, field: 'player_number', message: `Number ${playerNumber} is used twice in this team` });
      used.add(playerNumber);
      numbersByTeam.set(teamId, used);
    }

    if (errors.length === before) {
      if (fullName) names.add(key(fullName));
      if (teamId) squad.set(teamId, (squad.get(teamId) ?? 0) + 1);
      rows.push({
        line,
        full_name: fullName,
        nickname,
        position: position!,
        player_number: playerNumber,
        rating: rating ?? 75,
        registration_status: status,
        team_id: teamId,
        photo_url: photo,
        notes,
        starting_bid: status === 'auction_pool' ? startingBid : null,
        phone: phone.ok ? phone.value : null,
      });
    }
  }
  return { rows: errors.length ? [] : rows, errors, warnings };
}
