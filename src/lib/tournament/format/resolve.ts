/**
 * Format configuration: resolution (stored partial format merged over OWNER_FORMAT), validation and
 * the stored-format parser the Worker and the demo store use for tournament_settings.extra_settings.format.
 */
import {
  DEFAULT_TIEBREAKERS,
  OWNER_FORMAT,
  type BracketMode,
  type FormatConfig,
  type FormatType,
  type KnockoutDecider,
  type MatchDay,
  type PotSeeding,
  type StoredFormat,
  type Tiebreaker,
} from './contract';

/** Key of the format in tournament_settings.extra_settings. */
export const FORMAT_SETTINGS_KEY = 'format';

export const FORMAT_TYPES: readonly FormatType[] = ['groups_knockout', 'knockout', 'league'];
export const BRACKET_MODES: readonly BracketMode[] = ['drawn', 'fixed'];
export const POT_SEEDINGS: readonly PotSeeding[] = ['random', 'auction_spend', 'manual'];
export const KNOCKOUT_DECIDERS: readonly KnockoutDecider[] = ['penalties', 'extra_time_then_penalties'];
export const TIEBREAKERS: readonly Tiebreaker[] = [
  'points', 'goal_difference', 'goals_for', 'h2h_points', 'h2h_goal_difference', 'h2h_goals_for', 'wins', 'fair_play', 'lots',
];

export const FORMAT_LIMITS = {
  maxGroups: 16,
  maxAdvance: 16,
  maxPitches: 8,
  maxMatchMinutes: 300,
  maxBreakMinutes: 300,
  maxRestSlots: 5,
  maxPoints: 10,
  maxPitchName: 40,
  maxKnockoutGapMinutes: 240,
} as const;

/** Legacy settings columns the format reads (points are kept in sync with points_win/draw/loss). */
export interface FormatSettingsInput {
  points_win?: number | null;
  points_draw?: number | null;
  points_loss?: number | null;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isInt = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;

/**
 * The effective format: `stored` (extra_settings.format, possibly partial or from an older build)
 * over OWNER_FORMAT, with points from the settings columns when the stored format has none.
 * Unknown or invalid stored values are ignored (the default is used), so a bad row never breaks a page.
 */
export function resolveFormat(stored?: StoredFormat | null, settings?: FormatSettingsInput | null): FormatConfig {
  const base = OWNER_FORMAT;
  const s: StoredFormat = isObj(stored) ? (parseStoredFormat(stored, { lenient: true }) as { value: StoredFormat }).value : {};
  const points = s.points ?? {
    win: settings?.points_win ?? base.points.win,
    draw: settings?.points_draw ?? base.points.draw,
    loss: settings?.points_loss ?? base.points.loss,
  };
  return {
    ...base,
    ...s,
    tiebreakers: s.tiebreakers?.length ? s.tiebreakers : [...DEFAULT_TIEBREAKERS],
    points: { ...base.points, ...points },
    schedule: { ...base.schedule, ...(s.schedule ?? {}) },
    ...(s.manualPots ? { manualPots: s.manualPots } : {}),
  };
}

export type ParsedFormat = { ok: true; value: StoredFormat } | { ok: false; error: string };

/**
 * Strict parser for a stored (partial) format: only known keys, each of the right type and range.
 * `lenient` drops bad keys instead of failing (used when reading what is stored).
 */
export function parseStoredFormat(raw: unknown, opts: { lenient?: boolean } = {}): ParsedFormat {
  if (!isObj(raw)) return { ok: false, error: 'format must be a JSON object' };
  const out: StoredFormat = {};
  const errors: string[] = [];
  const bad = (msg: string) => errors.push(msg);
  for (const [k, v] of Object.entries(raw)) {
    if (v === undefined) continue;
    switch (k) {
      case 'type':
        if ((FORMAT_TYPES as readonly unknown[]).includes(v)) out.type = v as FormatType;
        else bad(`format.type must be one of ${FORMAT_TYPES.join(', ')}`);
        break;
      case 'groups':
        if (isInt(v, 1, FORMAT_LIMITS.maxGroups)) out.groups = v;
        else bad(`format.groups must be an integer from 1 to ${FORMAT_LIMITS.maxGroups}`);
        break;
      case 'advancePerGroup':
        if (isInt(v, 1, FORMAT_LIMITS.maxAdvance)) out.advancePerGroup = v;
        else bad(`format.advancePerGroup must be an integer from 1 to ${FORMAT_LIMITS.maxAdvance}`);
        break;
      case 'legs':
        if (v === 1 || v === 2) out.legs = v;
        else bad('format.legs must be 1 or 2');
        break;
      case 'thirdPlace':
      case 'avoidSameGroup':
        if (typeof v === 'boolean') out[k] = v;
        else bad(`format.${k} must be true or false`);
        break;
      case 'bracket':
        if ((BRACKET_MODES as readonly unknown[]).includes(v)) out.bracket = v as BracketMode;
        else bad(`format.bracket must be one of ${BRACKET_MODES.join(', ')}`);
        break;
      case 'seeding':
        if ((POT_SEEDINGS as readonly unknown[]).includes(v)) out.seeding = v as PotSeeding;
        else bad(`format.seeding must be one of ${POT_SEEDINGS.join(', ')}`);
        break;
      case 'knockoutDecider':
        if ((KNOCKOUT_DECIDERS as readonly unknown[]).includes(v)) out.knockoutDecider = v as KnockoutDecider;
        else bad(`format.knockoutDecider must be one of ${KNOCKOUT_DECIDERS.join(', ')}`);
        break;
      case 'manualPots':
        if (v === null) break;
        if (
          Array.isArray(v) &&
          v.length <= 64 &&
          v.every(pot => Array.isArray(pot) && pot.length <= 64 && pot.every(id => typeof id === 'string' && id.length > 0 && id.length <= 64))
        ) {
          const seen = new Set<string>();
          const dup = (v as string[][]).flat().some(id => (seen.has(id) ? true : (seen.add(id), false)));
          if (dup) bad('format.manualPots lists a team twice');
          else out.manualPots = (v as string[][]).map(p => [...p]).filter(p => p.length);
        } else bad('format.manualPots must be a list of lists of team ids');
        break;
      case 'tiebreakers':
        if (Array.isArray(v) && v.length >= 1 && v.length <= TIEBREAKERS.length && v.every(t => (TIEBREAKERS as readonly unknown[]).includes(t)) && new Set(v).size === v.length) {
          out.tiebreakers = [...(v as Tiebreaker[])];
        } else bad(`format.tiebreakers must be a list of distinct values from ${TIEBREAKERS.join(', ')}`);
        break;
      case 'points':
        if (isObj(v) && isInt(v.win, 0, FORMAT_LIMITS.maxPoints) && isInt(v.draw, 0, FORMAT_LIMITS.maxPoints) && isInt(v.loss, 0, FORMAT_LIMITS.maxPoints) && v.win >= v.draw && v.draw >= v.loss) {
          out.points = { win: v.win, draw: v.draw, loss: v.loss };
        } else bad(`format.points must be { win, draw, loss } integers 0-${FORMAT_LIMITS.maxPoints} with win >= draw >= loss`);
        break;
      case 'schedule': {
        if (!isObj(v)) {
          bad('format.schedule must be an object');
          break;
        }
        const sch: Partial<FormatConfig['schedule']> = {};
        for (const [sk, sv] of Object.entries(v)) {
          if (sv === undefined) continue;
          switch (sk) {
            case 'start':
              if (sv === null) sch.start = null;
              else if (typeof sv === 'string' && sv.length <= 40 && !Number.isNaN(Date.parse(withZone(sv, 0)))) sch.start = sv;
              else bad('format.schedule.start must be a date-time (e.g. 2026-12-20T09:00) or null');
              break;
            case 'pitches':
              if (isInt(sv, 1, FORMAT_LIMITS.maxPitches)) sch.pitches = sv;
              else bad(`format.schedule.pitches must be an integer from 1 to ${FORMAT_LIMITS.maxPitches}`);
              break;
            case 'pitchNames':
              if (Array.isArray(sv) && sv.length <= FORMAT_LIMITS.maxPitches && sv.every(n => typeof n === 'string' && n.trim().length > 0 && n.length <= FORMAT_LIMITS.maxPitchName)) {
                sch.pitchNames = (sv as string[]).map(n => n.trim());
              } else bad(`format.schedule.pitchNames must be up to ${FORMAT_LIMITS.maxPitches} names of 1-${FORMAT_LIMITS.maxPitchName} characters`);
              break;
            case 'matchMinutes':
              if (isInt(sv, 1, FORMAT_LIMITS.maxMatchMinutes)) sch.matchMinutes = sv;
              else bad(`format.schedule.matchMinutes must be an integer from 1 to ${FORMAT_LIMITS.maxMatchMinutes}`);
              break;
            case 'breakMinutes':
              if (isInt(sv, 0, FORMAT_LIMITS.maxBreakMinutes)) sch.breakMinutes = sv;
              else bad(`format.schedule.breakMinutes must be an integer from 0 to ${FORMAT_LIMITS.maxBreakMinutes}`);
              break;
            case 'minRestSlots':
              if (isInt(sv, 0, FORMAT_LIMITS.maxRestSlots)) sch.minRestSlots = sv;
              else bad(`format.schedule.minRestSlots must be an integer from 0 to ${FORMAT_LIMITS.maxRestSlots}`);
              break;
            case 'utcOffsetMinutes':
              if (isInt(sv, -720, 840)) sch.utcOffsetMinutes = sv;
              else bad('format.schedule.utcOffsetMinutes must be an integer from -720 to 840');
              break;
            case 'days': {
              if (sv === null) {
                sch.days = null;
                break;
              }
              const list = Array.isArray(sv) && sv.every(isObj) ? (sv as Record<string, unknown>[]).map(d => ({ date: d.date, start: d.start, end: d.end }) as MatchDay) : null;
              const issue = list ? matchDaysProblem(list) : 'a list of { date, start, end }';
              if (list && !issue) sch.days = list.map(d => ({ date: d.date, start: d.start, end: d.end }));
              else bad(`format.schedule.days: ${issue}`);
              break;
            }
            case 'breakMode':
              if (sv === 'fit' || sv === 'fixed') sch.breakMode = sv;
              else bad("format.schedule.breakMode must be 'fit' or 'fixed'");
              break;
            case 'knockoutGapMinutes':
              if (isInt(sv, 0, FORMAT_LIMITS.maxKnockoutGapMinutes)) sch.knockoutGapMinutes = sv;
              else bad(`format.schedule.knockoutGapMinutes must be an integer from 0 to ${FORMAT_LIMITS.maxKnockoutGapMinutes}`);
              break;
            default:
              bad(`format.schedule.${sk} is not a schedule setting`);
          }
        }
        out.schedule = sch as FormatConfig['schedule'];
        break;
      }
      default:
        bad(`format.${k} is not a format setting`);
    }
  }
  if (errors.length && !opts.lenient) return { ok: false, error: errors.join('; ') };
  return { ok: true, value: out };
}

/** RFC 7396-style merge of a stored format with a patch (null removes a key; arrays are replaced). */
export function mergeStoredFormat(current: StoredFormat | null | undefined, patch: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = isObj(current) ? { ...current } : {};
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete out[k];
    else if (isObj(v) && isObj(out[k])) out[k] = mergeStoredFormat(out[k] as StoredFormat, v);
    else out[k] = v;
  }
  return out;
}

/**
 * Problems with a complete format, optionally for a number of teams (draw time). Empty = valid.
 * Team rules: groups_knockout needs at least 2 teams per group, advancePerGroup <= the smallest
 * group, and at least 2 qualifiers; league and knockout need 2 teams.
 */
export function formatProblems(f: FormatConfig, teamCount?: number): string[] {
  const p: string[] = [];
  const parsed = parseStoredFormat(f);
  if (!parsed.ok) p.push(parsed.error);
  if (f.type === 'groups_knockout' && f.groups * f.advancePerGroup < 2) p.push('At least 2 teams must qualify for the knockout rounds (groups x advancePerGroup >= 2).');
  if (f.seeding === 'manual' && f.type !== 'knockout' && !(f.manualPots && f.manualPots.length)) p.push('Manual seeding needs the pots (manualPots).');
  if (teamCount !== undefined) {
    if (teamCount < 2) p.push('At least 2 teams are needed.');
    if (f.type === 'groups_knockout') {
      if (teamCount < f.groups * 2) p.push(`${f.groups} groups need at least ${f.groups * 2} teams (2 per group); there are ${teamCount}.`);
      const smallest = Math.floor(teamCount / f.groups);
      if (smallest >= 2 && f.advancePerGroup > smallest) p.push(`advancePerGroup (${f.advancePerGroup}) is more than the smallest group (${smallest} teams).`);
    }
  }
  return p;
}

/** Group sizes for `teams` teams in `groups` groups: the first (teams % groups) groups get one more. */
export function groupSizes(teams: number, groups: number): number[] {
  const base = Math.floor(teams / groups);
  const extra = teams % groups;
  return Array.from({ length: groups }, (_, i) => base + (i < extra ? 1 : 0));
}

/** Group letter by index: A..Z, then AA, AB... */
export function groupLetter(i: number): string {
  let s = '';
  let n = i;
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return s;
}

/** The letter of a stored group name ("Group A" -> "A"; anything else as is). */
export function letterOfGroupName(name: string): string {
  return name.replace(/^group\s+/i, '').trim() || name;
}

/** Most match days a format can list. */
export const MAX_MATCH_DAYS = 14;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Why a list of match days is not valid (null = fine): dates, HH:mm times, end after start, in order, no overlap. */
export function matchDaysProblem(days: readonly MatchDay[]): string | null {
  if (days.length > MAX_MATCH_DAYS) return `At most ${MAX_MATCH_DAYS} match days.`;
  for (const [i, d] of days.entries()) {
    const n = days.length > 1 ? ` ${i + 1}` : '';
    if (!d || typeof d.date !== 'string' || !DATE_RE.test(d.date) || Number.isNaN(Date.parse(`${d.date}T00:00:00Z`))) return `Match day${n}: pick a date.`;
    if (typeof d.start !== 'string' || !TIME_RE.test(d.start) || typeof d.end !== 'string' || !TIME_RE.test(d.end)) return `Match day${n}: times are HH:mm.`;
    if (minutesOf(d.end) <= minutesOf(d.start)) return `Match day${n}: the end must be after the start.`;
    if (i > 0) {
      const p = days[i - 1];
      if (`${d.date}T${d.start}` < `${p.date}T${p.end}`) return `Match day${n} starts before match day ${i} ends: list them in order.`;
    }
  }
  return null;
}

/** `iso` with an offset appended when it has none (offset in minutes east of UTC). */
export function withZone(iso: string, offsetMinutes: number): string {
  if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(iso)) return iso;
  const sign = offsetMinutes >= 0 ? '+' : '-';
  const abs = Math.abs(offsetMinutes);
  const hh = String(Math.floor(abs / 60)).padStart(2, '0');
  const mm = String(abs % 60).padStart(2, '0');
  const t = /T\d{2}:\d{2}$/.test(iso) ? `${iso}:00` : iso.includes('T') ? iso : `${iso}T09:00:00`;
  return `${t}${sign}${hh}:${mm}`;
}

/**
 * First kick-off: format.schedule.start, else the tournament date + start time (else 09:00), else
 * today 09:00; a local time without an offset is read at schedule.utcOffsetMinutes (default UTC).
 */
export function scheduleStart(f: FormatConfig, tournament?: { tournament_date?: string | null; start_time?: string | null } | null, now = new Date()): Date {
  const off = f.schedule.utcOffsetMinutes ?? 0;
  if (f.schedule.start) {
    const d = new Date(withZone(f.schedule.start, off));
    if (!Number.isNaN(d.getTime())) return d;
  }
  const date = tournament?.tournament_date && /^\d{4}-\d{2}-\d{2}/.test(tournament.tournament_date) ? tournament.tournament_date.slice(0, 10) : now.toISOString().slice(0, 10);
  const time = tournament?.start_time && /^\d{2}:\d{2}/.test(tournament.start_time) ? tournament.start_time.slice(0, 5) : '09:00';
  return new Date(withZone(`${date}T${time}`, off));
}

/** The legacy tournament_settings columns, kept in step with the format on every format save. */
export interface LegacyFormatColumns {
  format: 'round_robin' | 'group_knockout' | 'straight_knockout';
  num_groups: number;
  teams_advancing_per_group: number;
  points_win: number;
  points_draw: number;
  points_loss: number;
  tie_breaker_rules: string[];
}

export function legacyFormatColumns(f: FormatConfig): LegacyFormatColumns {
  return {
    format: f.type === 'league' ? 'round_robin' : f.type === 'knockout' ? 'straight_knockout' : 'group_knockout',
    num_groups: f.type === 'groups_knockout' ? f.groups : 1,
    teams_advancing_per_group: Math.max(1, f.advancePerGroup),
    points_win: f.points.win,
    points_draw: f.points.draw,
    points_loss: f.points.loss,
    tie_breaker_rules: [...f.tiebreakers],
  };
}

/** Format fields that cannot change once the group draw has started. */
export const FORMAT_STRUCTURE = ['type', 'groups', 'legs', 'seeding', 'manualPots'] as const;

export type FormatSavePlan =
  | { ok: true; stored: StoredFormat | null; columns: Partial<Omit<LegacyFormatColumns, 'tie_breaker_rules'>> & { tie_breaker_rules?: string[] } }
  | { ok: false; status: number; code: string; message: string };

/**
 * A settings save that touches the format (`patch`: merge patch of extra_settings.format, null =
 * back to the default; undefined = not sent) or the points columns. Returns the stored format to
 * write whole and the legacy columns to write, or null when neither changes. Same rules on the
 * Worker and in the demo store: strict validation (400 invalid_format), structure locked once the
 * draw started (409 format_locked), a format save writes every legacy column, a points-only save
 * updates a stored format's points.
 */
export function planFormatSave(input: {
  current: StoredFormat | null;
  patch: Record<string, unknown> | null | undefined;
  columns: { points_win: number; points_draw: number; points_loss: number };
  pointsTouched: boolean;
  stage: string | null;
}): FormatSavePlan | null {
  const { current, patch, columns, pointsTouched } = input;
  if (patch === undefined && !pointsTouched) return null;
  const pts = { win: columns.points_win, draw: columns.points_draw, loss: columns.points_loss };
  let next: Record<string, unknown> | null;
  if (patch === undefined) {
    if (!current?.points) return null;
    next = { ...current, points: pts };
  } else {
    next = patch === null ? null : mergeStoredFormat(current, patch);
    if (next && pointsTouched && !(patch && 'points' in patch)) next.points = pts;
  }
  let stored: StoredFormat | null = null;
  if (next) {
    const parsed = parseStoredFormat(next);
    if (!parsed.ok) return { ok: false, status: 400, code: 'invalid_format', message: parsed.error };
    stored = parsed.value;
    const problems = formatProblems(resolveFormat(stored, columns));
    if (problems.length) return { ok: false, status: 400, code: 'invalid_format', message: problems.join(' ') };
  }
  if ((input.stage ?? 'setup') !== 'setup') {
    const before = resolveFormat(current, columns);
    const after = resolveFormat(stored, columns);
    const changed = FORMAT_STRUCTURE.filter(k => JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null));
    if (changed.length) return { ok: false, status: 409, code: 'format_locked', message: `The draw has started: ${changed.join(', ')} can no longer change (reset the draw first).` };
  }
  const resolved = resolveFormat(stored, columns);
  if (patch === undefined) return { ok: true, stored, columns: { points_win: resolved.points.win, points_draw: resolved.points.draw, points_loss: resolved.points.loss } };
  return { ok: true, stored, columns: legacyFormatColumns(resolved) };
}
