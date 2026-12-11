/**
 * Badminton admin client (docs/design/BADMINTON.md section 2): categories and courts
 * (extra_settings.badminton, merged so the recorded champions stay), entries (a team with its
 * category and one or two players, through the usual teams / players routes), and the draws
 * (liveApi: `POST /api/tournaments/:id/badminton/draw` and `/advance`, or the offline demo).
 */
import { dataService } from '@/lib/supabase/dataService';
import { liveApi } from '@/lib/matchday/liveApi';
import { normalizePhone } from '@/lib/phone';
import type { Match, Player, Team, TournamentSettings } from '@/types/database.types';
import { badmintonSettings, type BadmintonCategory, type BadmintonSettings, type CategoryKind } from './badminton';
import type { DrawOrder } from './badmintonDraw';

/* ------------------------------------------------------------------ categories */

/** The usual events, for the admin's quick add. */
export const CATEGORY_PRESETS: { kind: CategoryKind; name: string; doubles: boolean }[] = [
  { kind: 'MS', name: "Men's Singles", doubles: false },
  { kind: 'WS', name: "Women's Singles", doubles: false },
  { kind: 'MD', name: "Men's Doubles", doubles: true },
  { kind: 'WD', name: "Women's Doubles", doubles: true },
  { kind: 'XD', name: 'Mixed Doubles', doubles: true },
  { kind: 'BS', name: "Boys' Singles", doubles: false },
  { kind: 'GS', name: "Girls' Singles", doubles: false },
  { kind: 'BD', name: "Boys' Doubles", doubles: true },
  { kind: 'GD', name: "Girls' Doubles", doubles: true },
  { kind: 'OPEN', name: 'Open', doubles: false },
];

/** A new category of a kind, with an id not used yet (MS, MS2...). */
export function newCategory(kind: CategoryKind, taken: readonly string[], rules = { best_of: 1, points_to_win: 11 }): BadmintonCategory {
  const preset = CATEGORY_PRESETS.find(p => p.kind === kind) ?? CATEGORY_PRESETS[CATEGORY_PRESETS.length - 1];
  const base = kind === 'OPEN' ? 'OP' : kind;
  let id = base;
  for (let n = 2; taken.includes(id); n++) id = `${base}${n}`;
  return {
    id,
    name: preset.name,
    kind,
    doubles: preset.doubles,
    rules: badmintonSettings({ badminton: { categories: [{ id, rules }] } }).categories[0].rules,
    format: 'lucky_loser',
    order: taken.length,
  };
}

/**
 * Saves the categories and courts. A merge patch of extra_settings.badminton: only these two keys
 * are sent, so the recorded champions (and any other key) stay as they are.
 */
export async function saveBadmintonSettings(tournamentId: string, settings: BadmintonSettings): Promise<TournamentSettings> {
  const clean: BadmintonSettings = {
    categories: settings.categories.map((c, i) => ({ ...c, order: i })),
    courts: settings.courts.map(c => c.trim()).filter(Boolean),
  };
  return dataService.updateTournamentSettings(tournamentId, { extra_settings: { badminton: clean } });
}

/* ------------------------------------------------------------------ entries */

export interface EntryPlayerInput {
  name: string;
  phone?: string | null;
  /** Club or academy, kept in the player's notes. */
  club?: string | null;
}

/** Entry colours, picked in turn (an entry has no logo: monogram or the players' photos). */
const ENTRY_COLOURS: [string, string][] = [
  ['#2563eb', '#1e3a8a'],
  ['#dc2626', '#7f1d1d'],
  ['#16a34a', '#14532d'],
  ['#d97706', '#78350f'],
  ['#7c3aed', '#4c1d95'],
  ['#0891b2', '#164e63'],
  ['#db2777', '#831843'],
  ['#4d7c0f', '#1a2e05'],
];

/** "Arun" or "Arun / Meera" (doubles). */
export const entryName = (players: readonly { name: string }[]) =>
  players
    .map(p => p.name.trim())
    .filter(Boolean)
    .join(' / ');

/** The phone as stored, or the problem to show. */
export function checkPhone(raw: string | null | undefined): { ok: true; value: string | null } | { ok: false; error: string } {
  const r = normalizePhone(raw ?? '');
  return r.ok ? r : { ok: false, error: `Phone ${r.error}` };
}

/**
 * Creates an entry: the team (named after its players, unique in the tournament) and its one or two
 * players, pre-registered on it.
 */
export async function createEntry(opts: { tournamentId: string; category: BadmintonCategory; players: EntryPlayerInput[]; existing: readonly Team[] }): Promise<Team> {
  const players = opts.players.filter(p => p.name.trim()).slice(0, opts.category.doubles ? 2 : 1);
  if (!players.length) throw new Error('Add the player’s name.');
  if (opts.category.doubles && players.length < 2) throw new Error('A doubles entry has two players.');
  const phones = players.map(p => checkPhone(p.phone));
  const bad = phones.find(p => !p.ok);
  if (bad && !bad.ok) throw new Error(bad.error);
  // Team names are unique in a tournament: the same player in two events gets the category added.
  const taken = new Set(opts.existing.map(t => t.name.toLowerCase()));
  let name = entryName(players).slice(0, 72);
  if (taken.has(name.toLowerCase())) name = `${name} (${opts.category.id})`;
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${entryName(players).slice(0, 64)} (${opts.category.id} ${n})`;
  const [primary, secondary] = ENTRY_COLOURS[opts.existing.length % ENTRY_COLOURS.length];
  const team = await dataService.createTeam({ tournament_id: opts.tournamentId, name, primary_color: primary, secondary_color: secondary, category: opts.category.id });
  for (let i = 0; i < players.length; i++) {
    const p = players[i];
    await dataService.createPlayer({
      tournament_id: opts.tournamentId,
      full_name: p.name.trim(),
      nickname: null,
      photo_url: null,
      position: 'ALL_ROUNDER',
      player_number: null,
      rating: 75,
      stats: {},
      notes: p.club?.trim() || null,
      phone: (phones[i] as { value: string | null }).value,
      registration_status: 'pre_registered',
      team_id: team.id,
    });
  }
  return team;
}

/** Removes an entry and its players (players of no other entry). Not once it has played. */
export async function deleteEntry(team: Team, matches: readonly Match[]): Promise<void> {
  if (matches.some(m => (m.home_team_id === team.id || m.away_team_id === team.id) && m.status !== 'scheduled')) {
    throw new Error('This entry has played: it stays in the draw.');
  }
  const playerIds = (team.members ?? []).map(m => m.player_id);
  await dataService.deleteTeam(team.id);
  for (const id of playerIds) await dataService.deletePlayer(id).catch(() => undefined);
}

/** Updates an entry's players (name, phone, club) and the entry's name after them. */
export async function updateEntry(team: Team, players: { player: Player; input: EntryPlayerInput }[], existing: readonly Team[]): Promise<void> {
  for (const { player, input } of players) {
    const phone = checkPhone(input.phone);
    if (!phone.ok) throw new Error(phone.error);
    await dataService.updatePlayer(player.id, { full_name: input.name.trim() || player.full_name, phone: phone.value, notes: input.club?.trim() || null });
  }
  const taken = new Set(existing.filter(t => t.id !== team.id).map(t => t.name.toLowerCase()));
  let name = entryName(players.map(p => ({ name: p.input.name || p.player.full_name }))).slice(0, 72);
  if (taken.has(name.toLowerCase())) name = `${name} (${team.category ?? 'entry'})`;
  if (name && name !== team.name) await dataService.updateTeam(team.id, { name });
}

/* ------------------------------------------------------------------ the draw */

/**
 * Draws round 1 of a category (entries as entered or shuffled; a bye for an odd count) and, as a
 * manual nudge, the next round once one has ended. Thin wrappers of the referee client
 * (src/lib/matchday/liveApi.ts: the Worker routes, or the demo with the same rules).
 */
export const drawCategory = (tournamentId: string, category: string, order: DrawOrder) => liveApi.badmintonDraw(tournamentId, category, order);
export const advanceCategory = (tournamentId: string, category: string) => liveApi.badmintonAdvance(tournamentId, category);
