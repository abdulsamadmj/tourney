/**
 * Column metadata for every D1 table (mirrors migrations/0001_schema.sql, 0005_multi_tenant.sql and
 * the auth_users / tournaments columns of 0006_auth_platform.sql; the auth and platform tables
 * of 0006 are not listed: only worker/auth/* and worker/platform/* write them).
 *
 * Used by the Worker to decode rows (0/1 -> boolean, JSON text -> value) and to
 * validate writes, and by scripts/migrate-supabase-to-cloudflare.ts to turn exported
 * Postgres rows into D1 INSERTs. Self-contained on purpose (no imports), so Node can
 * load it directly with type stripping.
 */

export type ColumnType = 'text' | 'int' | 'bool' | 'json' | 'timestamp' | 'date' | 'time';

export interface ColumnDef {
  type: ColumnType;
  /** NULL allowed. */
  nullable?: boolean;
  /** Allowed values (CHECK ... IN (...)). */
  enum?: readonly string[];
  /** Inclusive bounds for ints. */
  min?: number;
  max?: number;
  /** Referenced table (foreign key on its `id`). */
  ref?: TableName;
}

export type TableName =
  | 'auth_users'
  | 'tournaments'
  | 'tournament_settings'
  | 'profiles'
  | 'teams'
  | 'team_wallets'
  | 'token_transactions'
  | 'players'
  | 'team_members'
  | 'auctions'
  | 'auction_players'
  | 'bids'
  | 'tournament_groups'
  | 'group_teams'
  | 'matches'
  | 'match_events'
  // 0005_multi_tenant.sql (D1 only: no Supabase counterpart)
  | 'tournament_members'
  | 'member_invites'
  | 'rate_events'
  | 'email_tokens'
  // 0016_tournament_format.sql (D1 only)
  | 'tournament_flow'
  // 0017_match_live.sql (D1 only)
  | 'tournament_referees'
  // 0018_lineups.sql (D1 only)
  | 'match_lineups';

/** Tables added by the multi-tenant migration. They do not exist in the old Supabase project. */
export const D1_ONLY_TABLES: readonly TableName[] = ['tournament_members', 'member_invites', 'rate_events', 'email_tokens', 'tournament_flow', 'tournament_referees', 'match_lineups'];

const text = (extra: Partial<ColumnDef> = {}): ColumnDef => ({ type: 'text', ...extra });
const ntext = (extra: Partial<ColumnDef> = {}): ColumnDef => ({ type: 'text', nullable: true, ...extra });
const int = (extra: Partial<ColumnDef> = {}): ColumnDef => ({ type: 'int', ...extra });
const nint = (extra: Partial<ColumnDef> = {}): ColumnDef => ({ type: 'int', nullable: true, ...extra });
const bool = (): ColumnDef => ({ type: 'bool' });
const ts = (): ColumnDef => ({ type: 'timestamp' });
const nts = (): ColumnDef => ({ type: 'timestamp', nullable: true });
const ref = (table: TableName, nullable = false): ColumnDef => ({ type: 'text', ref: table, nullable });

export const TOURNAMENT_STATUS = ['draft', 'registration', 'auction', 'ready', 'in_progress', 'completed'] as const;
export const ROLES = ['admin', 'captain'] as const;
export const POSITIONS = ['GK', 'DEF', 'MID', 'FWD', 'ALL_ROUNDER'] as const;
export const REGISTRATION_STATUS = ['pre_registered', 'auction_pool', 'withdrawn'] as const;
export const AUCTION_STATUS = ['pending', 'active', 'paused', 'completed'] as const;
export const AUCTION_PHASE = ['auction', 'randomiser', 'squad_reveal', 'done'] as const;
export const AUCTION_PLAYER_STATUS = ['upcoming', 'in_ring', 'sold', 'unsold', 'passed'] as const;
export const MATCH_STATUS = ['scheduled', 'live', 'completed', 'postponed', 'cancelled'] as const;
export const MATCH_STAGE = ['group', 'quarter_final', 'semi_final', 'third_place', 'final'] as const;
/** match_events.event_type: every MatchEventKind (0017; src/lib/matchday/contract.ts). The first six are 0001's. */
export const MATCH_EVENT_TYPE = [
  'goal', 'yellow_card', 'red_card', 'own_goal', 'penalty_goal', 'substitution',
  'kickoff', 'half_time', 'full_time', 'penalty_miss', 'second_yellow', 'save', 'chance', 'woodwork',
  'foul', 'corner', 'offside', 'injury', 'shootout_kick', 'pause', 'resume', 'custom',
] as const;
/** matches.live_phase (0017). */
export const LIVE_PHASES = ['playing', 'break'] as const;
export const FORMATS = ['round_robin', 'group_knockout', 'straight_knockout'] as const;
/** tournament_flow.stage (0016; src/lib/tournament/format/contract.ts TournamentStage). */
export const TOURNAMENT_STAGES = ['setup', 'group_draw', 'group_stage', 'knockout_draw', 'knockout', 'league', 'completed'] as const;
export const MEDIA_BUCKETS = ['player-photos', 'team-logos', 'tournament-assets'] as const;
export const TOURNAMENT_ROLES = ['owner', 'admin'] as const;
export const PLATFORM_ROLES = ['user', 'admin'] as const;
/** tournaments.sport (0022; src/lib/sport/sport.ts). */
export const SPORTS = ['football', 'badminton'] as const;

export const TABLES: Record<TableName, Record<string, ColumnDef>> = {
  auth_users: {
    id: text(),
    email: text(),
    password_hash: text(),
    must_change_password: bool(),
    disabled: bool(),
    last_sign_in_at: nts(),
    email_verified_at: nts(),
    is_platform_admin: bool(),
    // 0006_auth_platform.sql (better-auth user fields; platform_role mirrors is_platform_admin)
    name: text(),
    email_verified: bool(),
    image: ntext(),
    platform_role: text({ enum: PLATFORM_ROLES }),
    disabled_reason: ntext(),
    disabled_until: nts(),
    created_at: ts(),
    updated_at: ts(),
  },
  tournaments: {
    id: text(),
    name: text(),
    slug: text(),
    description: ntext(),
    logo_url: ntext(),
    banner_url: ntext(),
    venue_name: ntext(),
    venue_address: ntext(),
    tournament_date: { type: 'date', nullable: true },
    start_time: { type: 'time', nullable: true },
    end_time: { type: 'time', nullable: true },
    status: text({ enum: TOURNAMENT_STATUS }),
    is_public: bool(),
    media_bytes: int({ min: 0 }),
    media_count: int({ min: 0 }),
    // 0006_auth_platform.sql: disabled by the platform admin
    disabled_at: nts(),
    disabled_reason: ntext(),
    // 0022_multi_sport.sql (src/lib/sport): chosen on create
    sport: text({ enum: SPORTS }),
    created_at: ts(),
    updated_at: ts(),
  },
  tournament_settings: {
    id: text(),
    tournament_id: ref('tournaments'),
    max_teams: int({ min: 2 }),
    initial_registered_players_per_team: int({ min: 0 }),
    min_squad_size: int({ min: 5 }),
    max_squad_size: int({ min: 5 }),
    players_on_field: int({ min: 5 }),
    allow_edit_teams_after_auction: bool(),
    token_budget_per_team: int({ min: 1 }),
    min_starting_bid: int({ min: 1 }),
    bid_increment: int({ min: 1 }),
    min_player_acquisition_price: int({ min: 1 }),
    max_players_per_team_auction: int({ min: 1 }),
    can_pass: bool(),
    nomination_by: text({ enum: ['admin', 'captain'] }),
    match_duration_minutes: int({ min: 1 }),
    half_duration_minutes: int({ min: 1 }),
    break_duration_minutes: int({ min: 0 }),
    default_time_between_matches_minutes: int({ min: 0 }),
    extra_time_enabled: bool(),
    penalties_enabled: bool(),
    format: text({ enum: FORMATS }),
    num_groups: int({ min: 1 }),
    teams_advancing_per_group: int({ min: 1 }),
    points_win: int(),
    points_draw: int(),
    points_loss: int(),
    tie_breaker_rules: { type: 'json' },
    extra_settings: { type: 'json' },
    created_at: ts(),
    updated_at: ts(),
  },
  // 0021_players_only_captains.sql: organisers only (role 'admin'). Captains, players and referees
  // have no profile (docs/design/CAPTAIN_AS_PLAYER.md).
  profiles: {
    id: ref('auth_users'),
    display_name: text(),
    email: ntext(),
    avatar_url: ntext(),
    role: text({ enum: ['admin'] }),
    created_at: ts(),
    updated_at: ts(),
  },
  teams: {
    id: text(),
    tournament_id: ref('tournaments'),
    name: text(),
    slug: text(),
    logo_url: ntext(),
    primary_color: text(),
    secondary_color: text(),
    // No captain column (0021): a team's captain is its squad player with players.is_captain. API
    // answers add the derived captain_player_id / captain_user_id (worker/db/captains.ts).
    status: text({ enum: ['active', 'inactive', 'disqualified'] }),
    // 0022: badminton, the entry's event (extra_settings.badminton.categories id)
    category: ntext(),
    created_at: ts(),
    updated_at: ts(),
  },
  team_wallets: {
    id: text(),
    tournament_id: ref('tournaments'),
    team_id: ref('teams'),
    allocated_tokens: int({ min: 0 }),
    spent_tokens: int({ min: 0 }),
    updated_at: ts(),
  },
  token_transactions: {
    id: text(),
    tournament_id: ref('tournaments'),
    team_id: ref('teams'),
    transaction_type: text({ enum: ['initial_allocation', 'auction_spend', 'adjustment', 'refund'] }),
    amount: int(),
    reference_id: ntext(),
    description: ntext(),
    created_at: ts(),
  },
  players: {
    id: text(),
    tournament_id: ref('tournaments'),
    full_name: text(),
    nickname: ntext(),
    photo_url: ntext(),
    position: text({ enum: POSITIONS }),
    player_number: nint({ min: 0, max: 999 }),
    rating: nint({ min: 40, max: 99 }),
    stats: { type: 'json', nullable: true },
    notes: ntext(),
    registration_status: text({ enum: REGISTRATION_STATUS }),
    // 0011_player_phone.sql: normalised by src/lib/phone.ts; private (PRIVATE_COLUMNS)
    phone: ntext(),
    // 0020 + 0021 (docs/design/CAPTAIN_AS_PLAYER.md): whether the player captains their squad's
    // team (the only record of captaincy), and their sign-in account (auth_users, a credential
    // only; captain or not). Never written through encodeWrite (not in PLAYER_FIELDS): only the
    // captain and link routes set them (worker/routes/captains.ts, players.ts).
    is_captain: bool(),
    user_id: ref('auth_users', true),
    created_at: ts(),
    updated_at: ts(),
  },
  team_members: {
    id: text(),
    tournament_id: ref('tournaments'),
    team_id: ref('teams'),
    player_id: ref('players'),
    assignment_type: text({ enum: ['pre_registered', 'auction_acquired', 'captain', 'replacement'] }),
    acquisition_price: int({ min: 0 }),
    jersey_number: nint(),
    assigned_at: ts(),
  },
  auctions: {
    id: text(),
    tournament_id: ref('tournaments'),
    status: text({ enum: AUCTION_STATUS }),
    current_player_id: ref('players', true),
    current_bid: int({ min: 0 }),
    current_bidder_team_id: ref('teams', true),
    bid_count: int({ min: 0 }),
    timer_seconds: int(),
    bid_reset_seconds: int({ min: 5, max: 120 }),
    auto_sell: bool(),
    auto_draw: bool(),
    // 0010_auction_phases.sql: phase_state is the JSON of RandomiserRoundState / SquadRevealState.
    phase: text({ enum: AUCTION_PHASE }),
    phase_state: { type: 'json', nullable: true },
    timer_started_at: nts(),
    started_at: nts(),
    ended_at: nts(),
    updated_at: ts(),
  },
  auction_players: {
    id: text(),
    tournament_id: ref('tournaments'),
    player_id: ref('players'),
    order_index: int(),
    status: text({ enum: AUCTION_PLAYER_STATUS }),
    starting_bid: int({ min: 1 }),
    final_price: nint({ min: 0 }),
    winning_team_id: ref('teams', true),
    auctioned_at: nts(),
    allocation: ntext(),
  },
  bids: {
    id: text(),
    tournament_id: ref('tournaments'),
    auction_id: ref('auctions'),
    player_id: ref('players'),
    team_id: ref('teams'),
    // The sign-in account that placed the bid (0021: auth_users; its player is the bidder).
    captain_user_id: ref('auth_users', true),
    amount: int({ min: 1 }),
    created_at: ts(),
  },
  tournament_groups: {
    id: text(),
    tournament_id: ref('tournaments'),
    name: text(),
    order_index: int(),
  },
  group_teams: {
    id: text(),
    group_id: ref('tournament_groups'),
    team_id: ref('teams'),
    // 0016_tournament_format.sql: draw position in the group (A1..A4) and the pot drawn from
    position: nint({ min: 1 }),
    pot: nint({ min: 1 }),
  },
  matches: {
    id: text(),
    tournament_id: ref('tournaments'),
    group_id: ref('tournament_groups', true),
    home_team_id: ref('teams', true),
    away_team_id: ref('teams', true),
    stage: text({ enum: MATCH_STAGE }),
    match_number: int(),
    scheduled_at: nts(),
    status: text({ enum: MATCH_STATUS }),
    venue: ntext(),
    home_score: int({ min: 0 }),
    away_score: int({ min: 0 }),
    winner_team_id: ref('teams', true),
    is_knockout: bool(),
    next_match_id: ref('matches', true),
    next_match_slot: ntext({ enum: ['home', 'away'] }),
    // 0016_tournament_format.sql (src/lib/tournament/format/contract.ts MatchFormatFields)
    code: ntext(),
    round: nint({ min: 1 }),
    home_source: ntext(),
    away_source: ntext(),
    home_pens: nint({ min: 0, max: 99 }),
    away_pens: nint({ min: 0, max: 99 }),
    loser_next_match_id: ref('matches', true),
    loser_next_match_slot: ntext({ enum: ['home', 'away'] }),
    current_minute: nint({ min: 0 }),
    started_at: nts(),
    completed_at: nts(),
    // 0017_match_live.sql (src/lib/matchday/contract.ts MatchClock)
    clock_period: nint({ min: 1, max: 5 }),
    clock_running: bool(),
    clock_started_at: nts(),
    clock_elapsed_ms: int({ min: 0 }),
    clock_period_minutes: nint({ min: 1 }),
    live_phase: ntext({ enum: LIVE_PHASES }),
    live_at: nts(),
    // 0022 (src/lib/sport/badminton.ts): the event, and the rally score (BadmintonScore)
    category: ntext(),
    score_detail: { type: 'json', nullable: true },
    created_at: ts(),
    updated_at: ts(),
  },
  match_events: {
    id: text(),
    match_id: ref('matches'),
    // Nullable since 0017 (neutral events: kick-off, half time, notes).
    team_id: ref('teams', true),
    player_id: ref('players', true),
    assist_player_id: ref('players', true),
    event_type: text({ enum: MATCH_EVENT_TYPE }),
    minute: int({ min: 0 }),
    description: ntext(),
    // 0017_match_live.sql
    player_in_id: ref('players', true),
    period: nint({ min: 1, max: 5 }),
    note: ntext(),
    data: { type: 'json', nullable: true },
    created_by: ref('auth_users', true),
    updated_at: nts(),
    created_at: ts(),
  },
  tournament_members: {
    tournament_id: ref('tournaments'),
    user_id: ref('auth_users'),
    role: text({ enum: TOURNAMENT_ROLES }),
    invited_by: ref('auth_users', true),
    created_at: ts(),
  },
  member_invites: {
    id: text(),
    tournament_id: ref('tournaments'),
    role: text({ enum: ['admin'] }),
    token_hash: text(),
    label: ntext(),
    created_by: ref('auth_users', true),
    created_at: ts(),
    expires_at: ts(),
    revoked_at: nts(),
    accepted_by: ref('auth_users', true),
    accepted_at: nts(),
  },
  rate_events: {
    id: int(),
    bucket: text(),
    key: text(),
    at: ts(),
  },
  tournament_flow: {
    tournament_id: ref('tournaments'),
    stage: text({ enum: TOURNAMENT_STAGES }),
    draw_state: { type: 'json', nullable: true },
    lots: { type: 'json', nullable: true },
    celebrate_at: nts(),
    updated_at: ts(),
  },
  // 0018_lineups.sql: starters [{player_id, x, y}], bench [player_id] (src/lib/matchday/contract.ts Lineup)
  match_lineups: {
    match_id: ref('matches'),
    team_id: ref('teams'),
    starters: { type: 'json' },
    bench: { type: 'json' },
    captain_player_id: ref('players', true),
    shape: ntext(),
    updated_at: ts(),
    updated_by: ref('auth_users', true),
  },
  tournament_referees: {
    tournament_id: ref('tournaments'),
    user_id: ref('auth_users'),
    label: text(),
    created_by: ref('auth_users', true),
    created_at: ts(),
    revoked_at: nts(),
  },
  email_tokens: {
    id: text(),
    user_id: ref('auth_users'),
    purpose: text({ enum: ['verify', 'reset'] }),
    token_hash: text(),
    created_at: ts(),
    expires_at: ts(),
    used_at: nts(),
  },
};

/**
 * Insert order that satisfies every foreign key (parents first). (`tournaments` preceded `profiles`
 * for profiles.tournament_id, 0005-0020; 0021 dropped that column, the order is kept.)
 */
export const TABLE_ORDER: readonly TableName[] = [
  'auth_users',
  'tournaments',
  'profiles',
  'tournament_members',
  'member_invites',
  'email_tokens',
  'rate_events',
  'tournament_settings',
  'teams',
  'team_wallets',
  'token_transactions',
  'players',
  'team_members',
  'auctions',
  'auction_players',
  'bids',
  'tournament_groups',
  'group_teams',
  'matches',
  'match_events',
  'tournament_flow',
  'tournament_referees',
  'match_lineups',
];

/** Normalise any timestamp Postgres/PostgREST/JS produces to ISO-8601 UTC with ms. */
export function toIsoTimestamp(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  const d = new Date(String(value));
  if (Number.isNaN(d.getTime())) throw new Error(`Invalid timestamp: ${String(value)}`);
  return d.toISOString();
}

/**
 * Columns that decodeRow leaves out unless asked (`keepPrivate`), so a `SELECT *` that reaches a
 * response never carries them by accident. players.phone (0011): only the tournament's owner,
 * co-admins and platform admins, and the captain of the player's team may see it
 * (worker/context.ts phoneScope, worker/db/queries.ts listPlayers / listTeams). A captain's number
 * is their player's (0021: captains have no profile).
 */
export const PRIVATE_COLUMNS: Partial<Record<TableName, readonly string[]>> = {
  players: ['phone'],
};

export interface DecodeOptions {
  /** Keep PRIVATE_COLUMNS (the caller has checked the viewer may see them). */
  keepPrivate?: boolean;
}

/** `obj` without the PRIVATE_COLUMNS of `table` (a copy; `obj` itself is not changed). */
export function stripPrivate<T extends object>(table: TableName, obj: T): T {
  const hidden = PRIVATE_COLUMNS[table];
  if (!hidden) return obj;
  const out = { ...obj } as Record<string, unknown>;
  for (const col of hidden) delete out[col];
  return out as T;
}

/**
 * Decode one D1 row of `table` into the shape the frontend types expect. PRIVATE_COLUMNS are
 * dropped unless `opts.keepPrivate`.
 */
export function decodeRow<T = Record<string, unknown>>(table: TableName, row: Record<string, unknown>, opts: DecodeOptions = {}): T {
  const cols = TABLES[table];
  const hidden = opts.keepPrivate ? undefined : PRIVATE_COLUMNS[table];
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (hidden?.includes(key)) continue;
    const def = cols[key];
    if (!def || value === null || value === undefined) {
      out[key] = value ?? null;
      continue;
    }
    if (def.type === 'bool') out[key] = value === 1 || value === true || value === '1';
    else if (def.type === 'json') out[key] = typeof value === 'string' ? safeJson(value) : value;
    else out[key] = value;
  }
  return out as T;
}

function safeJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/** Decode rows whose columns are prefixed (e.g. `p__full_name` for a joined player). */
export function decodePrefixed<T>(table: TableName, row: Record<string, unknown>, prefix: string): T | null {
  const picked: Record<string, unknown> = {};
  let any = false;
  for (const [key, value] of Object.entries(row)) {
    if (!key.startsWith(prefix)) continue;
    picked[key.slice(prefix.length)] = value;
    if (value !== null && value !== undefined) any = true;
  }
  return any ? decodeRow<T>(table, picked) : null;
}

export type FieldError = { field: string; message: string };

/**
 * Validate and encode a write payload for `table`.
 * - columns in `allowed` are type-checked and encoded (booleans as 0/1, JSON as text);
 * - other columns of the table (id, created_at, ...) are dropped, so a client may send
 *   back a whole row it loaded, as TournamentSettingsPage does;
 * - keys that are not columns at all are rejected, except embedded relations listed in
 *   `relations` (e.g. `wallet`, `members`), which are dropped.
 */
export function encodeWrite(
  table: TableName,
  input: Record<string, unknown>,
  allowed: readonly string[],
  relations: readonly string[] = [],
): { values: Record<string, string | number | null>; errors: FieldError[] } {
  const cols = TABLES[table];
  const values: Record<string, string | number | null> = {};
  const errors: FieldError[] = [];
  for (const [field, raw] of Object.entries(input)) {
    if (raw === undefined) continue;
    const def = cols[field];
    if (!def) {
      if (!relations.includes(field)) errors.push({ field, message: 'is not a known field' });
      continue;
    }
    if (!allowed.includes(field)) continue;
    const result = encodeValue(def, raw);
    if ('error' in result) errors.push({ field, message: result.error });
    else values[field] = result.value;
  }
  return { values, errors };
}

const MAX_TEXT = 4000;

export function encodeValue(def: ColumnDef, raw: unknown): { value: string | number | null } | { error: string } {
  if (raw === null) return def.nullable ? { value: null } : { error: 'must not be null' };
  switch (def.type) {
    case 'text': {
      if (typeof raw !== 'string') return { error: 'must be a string' };
      if (raw.length > MAX_TEXT) return { error: `must be at most ${MAX_TEXT} characters` };
      if (def.enum && !def.enum.includes(raw)) return { error: `must be one of ${def.enum.join(', ')}` };
      return { value: raw };
    }
    case 'int': {
      if (typeof raw !== 'number' || !Number.isInteger(raw)) return { error: 'must be an integer' };
      if (def.min !== undefined && raw < def.min) return { error: `must be >= ${def.min}` };
      if (def.max !== undefined && raw > def.max) return { error: `must be <= ${def.max}` };
      return { value: raw };
    }
    case 'bool':
      if (typeof raw !== 'boolean') return { error: 'must be a boolean' };
      return { value: raw ? 1 : 0 };
    case 'json': {
      if (typeof raw !== 'object') return { error: 'must be a JSON object or array' };
      const encoded = JSON.stringify(raw);
      if (encoded.length > MAX_TEXT) return { error: 'is too large' };
      return { value: encoded };
    }
    case 'timestamp': {
      if (typeof raw !== 'string') return { error: 'must be an ISO timestamp string' };
      try {
        return { value: toIsoTimestamp(raw) };
      } catch {
        return { error: 'must be an ISO timestamp' };
      }
    }
    case 'date':
      if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return { error: 'must be YYYY-MM-DD' };
      return { value: raw };
    case 'time':
      if (typeof raw !== 'string' || !/^\d{2}:\d{2}(:\d{2})?$/.test(raw)) return { error: 'must be HH:MM[:SS]' };
      return { value: raw.length === 5 ? `${raw}:00` : raw };
  }
}
