#!/usr/bin/env node
/**
 * The offline demo's tournament (src/lib/demo/seed.ts) as a roster file for the narration scripts
 * (`RosterFile` in inventory.ts): teams with their squad members, every player, the auction pool
 * with its opening prices, and the settings (increment, minimum opening, budget).
 *
 * The seed's player notes are scouting blurbs, not organisations, so they are left out (the
 * commentary would otherwise read them as "{org}" and render origin lines for them).
 *
 *   node scripts/narration/demo-roster.ts --out .narration/roster.demo.json
 *   node scripts/narration/demo-roster.ts > roster.json
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { INITIAL_AUCTION_PLAYERS, INITIAL_PLAYERS, INITIAL_SETTINGS, INITIAL_TEAMS, INITIAL_TEAM_MEMBERS } from '../../src/lib/demo/seed.ts';
import type { RosterFile } from './inventory.ts';

type SeedPlayer = (typeof INITIAL_PLAYERS)[number];

const player = (p: SeedPlayer) => ({ id: p.id, full_name: p.full_name, position: p.position ?? null, notes: null });

/** The demo seed as a RosterFile (pure). */
export function demoRoster(): RosterFile {
  const byId = new Map(INITIAL_PLAYERS.map(p => [p.id, p]));
  return {
    teams: INITIAL_TEAMS.map(t => ({
      id: t.id,
      name: t.name,
      members: INITIAL_TEAM_MEMBERS.filter(m => m.team_id === t.id).map(m => {
        const p = byId.get(m.player_id);
        return { player: p ? player(p) : null };
      }),
    })),
    players: INITIAL_PLAYERS.map(player),
    auctionPlayers: INITIAL_AUCTION_PLAYERS.map(ap => {
      const p = byId.get(ap.player_id);
      return { starting_bid: ap.starting_bid, player: p ? player(p) : null };
    }),
    settings: {
      bid_increment: INITIAL_SETTINGS.bid_increment,
      min_starting_bid: INITIAL_SETTINGS.min_starting_bid,
      token_budget_per_team: INITIAL_SETTINGS.token_budget_per_team,
    },
  };
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const i = argv.indexOf('--out');
  const json = `${JSON.stringify(demoRoster(), null, 2)}\n`;
  if (i >= 0 && argv[i + 1]) {
    const out = resolve(argv[i + 1]);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, json);
    const r = demoRoster();
    console.error(`demo roster: ${r.teams.length} teams, ${r.players.length} players (${r.auctionPlayers?.length ?? 0} in the auction pool) -> ${out}`);
  } else process.stdout.write(json);
}
