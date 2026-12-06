/**
 * Demo auction simulator: fakes captains bidding and an auctioneer selling, using only
 * public dataService methods. Demo/offline mode only (no-op when Supabase is configured).
 *
 * Always drives the seeded tournament (DEFAULT_TOURNAMENT_ID), whichever tournament the tab
 * shows (docs/design/MULTI_TENANT.md section 5): every call passes its id, so a tab on another
 * tournament, or the dashboard, never sends simulated bids anywhere else.
 */
import { dataService, seededDemoTournament } from '@/lib/supabase/dataService';
import { BACKEND } from '@/lib/backend';
import type { Team } from '@/types/database.types';
import { buildScenario, type NarrationScenarioId } from './narrationScenarios';

export const isDemoMode = () => BACKEND === 'demo';

const rand = (min: number, max: number) => min + Math.random() * (max - min);
const randInt = (min: number, max: number) => Math.floor(rand(min, max + 1));
const pick = <T,>(arr: T[]): T => arr[Math.floor(Math.random() * arr.length)];
const left = (t: Team) => (t.wallet ? t.wallet.allocated_tokens - t.wallet.spent_tokens : 0);

/** The seeded tournament and its auction (never the active slug's tournament). */
async function context() {
  const { tournament, settings, stage } = seededDemoTournament();
  const auction = await dataService.getAuctionSession(tournament.id);
  return { tournament, settings, auction, stage };
}

/**
 * The autopilot stands down once the auction is over: the admin finished it, or the tournament has
 * moved on to the draws and matches (it must never put a player back in the ring or reseed then).
 */
export function autopilotShouldWait(c: { stage: string; auction: { phase?: string | null; status?: string | null } | null }): boolean {
  if (c.stage !== 'setup') return true;
  if (!c.auction) return false;
  return (c.auction.phase ?? 'auction') !== 'auction' || c.auction.status === 'completed';
}

export interface SimResult {
  ok: boolean;
  message: string;
}

/** One bid from a random eligible team (not the leader, can afford, squad not full). */
export async function simulateBid(): Promise<SimResult> {
  if (!isDemoMode()) return { ok: false, message: 'Simulator is demo-mode only' };
  const { tournament, settings, auction } = await context();
  if (!auction?.current_player_id) return { ok: false, message: 'No player in the ring' };
  const teams = await dataService.getTeams(tournament.id);
  const inc = settings.bid_increment || 10;
  const opening = !auction.current_bidder_team_id;
  const maxSquad = settings.max_squad_size;

  const candidates = (amount: number) =>
    teams.filter(
      t => t.id !== auction.current_bidder_team_id && left(t) >= amount && (t.members?.length ?? 0) < maxSquad
    );

  let amount = opening ? auction.current_bid : auction.current_bid + inc * randInt(1, 3);
  let eligible = candidates(amount);
  if (!eligible.length && !opening) {
    amount = auction.current_bid + inc;
    eligible = candidates(amount);
  }
  if (!eligible.length) return { ok: false, message: `No team can bid ${amount}` };

  const team = pick(eligible);
  try {
    await dataService.placeBid(tournament.id, auction.current_player_id, team.id, amount);
    return { ok: true, message: `${team.name} bids ${amount}` };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}

/** Sell the in-ring player to the current leader. */
export async function simulateSell(): Promise<SimResult> {
  if (!isDemoMode()) return { ok: false, message: 'Simulator is demo-mode only' };
  const { tournament, auction } = await context();
  if (!auction?.current_player_id) return { ok: false, message: 'No player in the ring' };
  if (!auction.current_bidder_team_id) return { ok: false, message: 'No bids yet: bid first or mark unsold' };
  try {
    const r = await dataService.sellPlayer(tournament.id, auction.current_player_id);
    return { ok: true, message: `Sold to ${r.winning_team_name ?? 'team'}` };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}

/** Mark the in-ring player unsold. */
export async function simulateUnsold(): Promise<SimResult> {
  if (!isDemoMode()) return { ok: false, message: 'Simulator is demo-mode only' };
  const { tournament, auction } = await context();
  if (!auction?.current_player_id) return { ok: false, message: 'No player in the ring' };
  await dataService.markPlayerUnsold(tournament.id, auction.current_player_id);
  return { ok: true, message: 'Marked unsold' };
}

/**
 * Draw the next player at random into the ring. If someone is still in the ring they are
 * resolved first (sold to the leader if there are bids, otherwise unsold).
 */
export async function nominateNext(): Promise<SimResult> {
  if (!isDemoMode()) return { ok: false, message: 'Simulator is demo-mode only' };
  const { tournament, auction } = await context();
  if (auction?.current_player_id) {
    if (auction.current_bidder_team_id) await simulateSell();
    else await simulateUnsold();
  }
  // The next player is a fair random draw from the pool, like the admin console's "Draw".
  const drawn = await dataService.nominateRandomPlayer(tournament.id);
  if (!drawn) return { ok: false, message: 'No upcoming players left' };
  return { ok: true, message: 'Nominated a random player' };
}

/** Toggle the auction between active and paused. */
export async function togglePause(): Promise<SimResult> {
  if (!isDemoMode()) return { ok: false, message: 'Simulator is demo-mode only' };
  const { tournament, auction } = await context();
  if (!auction) return { ok: false, message: 'No auction session' };
  const next = auction.status === 'paused' ? 'active' : 'paused';
  await dataService.updateAuctionStatus(tournament.id, next);
  return { ok: true, message: next === 'paused' ? 'Auction paused' : 'Auction resumed' };
}

/** Rapid-fire bids (default 3, ~300ms apart). */
export async function simulateBurst(count = 3, gapMs = 300): Promise<SimResult> {
  let placed = 0;
  for (let i = 0; i < count; i++) {
    if (i) await sleep(gapMs);
    if ((await simulateBid()).ok) placed++;
  }
  return { ok: placed > 0, message: `Burst: ${placed}/${count} bids` };
}

/** The dock's reset: the seeded tournament starts over; tournaments created in this browser are kept. */
export function resetDemo(): SimResult {
  if (!isDemoMode()) return { ok: false, message: 'Simulator is demo-mode only' };
  dataService.resetDemoData({ seededOnly: true }); // autopilot (if running) just carries on with the fresh seed
  return { ok: true, message: 'Demo auction reset' };
}

// ---------------------------------------------------------------------------
// Narration scenarios (DemoDock: Duel, Frenzy, Lull, Record)
// ---------------------------------------------------------------------------
let scenarioToken = 0;
let scenarioRunning: NarrationScenarioId | null = null;
const scenarioListeners = new Set<(running: NarrationScenarioId | null) => void>();

function setScenarioRunning(v: NarrationScenarioId | null) {
  if (scenarioRunning === v) return;
  scenarioRunning = v;
  scenarioListeners.forEach(l => l(v));
}

export const runningScenario = () => scenarioRunning;

export function onScenarioChange(cb: (running: NarrationScenarioId | null) => void): () => void {
  scenarioListeners.add(cb);
  return () => scenarioListeners.delete(cb);
}

/** Stop the running scenario after its current step (the lot stays in the ring as it is). */
export function stopScenario() {
  scenarioToken++;
  setScenarioRunning(null);
}

/** Sleep in short slices so a stop takes effect quickly. */
async function scenarioSleep(ms: number, token: number) {
  const end = Date.now() + ms;
  while (token === scenarioToken && Date.now() < end) await new Promise(r => setTimeout(r, Math.min(100, Math.max(0, end - Date.now()))));
}

/** One quick sale (opening bid, then the hammer) to build up the session history. */
async function quickSale(token: number): Promise<boolean> {
  const { tournament, auction } = await context();
  if (token !== scenarioToken || !auction?.current_player_id) return false;
  const teams = await dataService.getTeams(tournament.id);
  const sold = (await dataService.getAuctionPlayers(tournament.id)).filter(ap => ap.status === 'sold').length;
  if (!auction.current_bidder_team_id) {
    const team = teams[sold % teams.length];
    try {
      await dataService.placeBid(tournament.id, auction.current_player_id, team.id, auction.current_bid);
    } catch {
      return false;
    }
    await scenarioSleep(1200, token);
  }
  if (token !== scenarioToken) return false;
  return (await simulateSell()).ok;
}

/**
 * Play one scripted lot in real time so the owner can hear the narrator read it (demo mode only).
 * Autopilot is switched off first. A fresh lot comes into the ring (a lot still in the ring with no
 * bids is used as it is); the record scenario first sells quick lots until three have sold.
 * `onStatus` gets progress text.
 */
export async function runNarrationScenario(id: NarrationScenarioId, onStatus: (msg: string) => void = () => {}): Promise<SimResult> {
  if (!isDemoMode()) return { ok: false, message: 'Simulator is demo-mode only' };
  if (scenarioRunning) return { ok: false, message: `${scenarioRunning} is still running` };
  setAutopilotEnabled(false);
  const token = ++scenarioToken;
  setScenarioRunning(id);
  const alive = () => token === scenarioToken;
  try {
    let { tournament, settings, auction } = await context();
    if (!auction) return { ok: false, message: 'No auction session' };
    if (auction.status !== 'active') await dataService.updateAuctionStatus(tournament.id, 'active');
    const inc = settings.bid_increment || 10;

    const soldCount = async () => (await dataService.getAuctionPlayers(tournament.id)).filter(ap => ap.status === 'sold').length;
    const need = buildScenario(id, { startingBid: 0, increment: inc, record: null }).needsSold;
    for (let guard = 0; need > 0 && (await soldCount()) < need && guard < need + 1 && alive(); guard++) {
      onStatus(`Warm-up: quick sale ${(await soldCount()) + 1} of ${need}`);
      if (!(await context()).auction?.current_player_id) await nominateNext();
      await scenarioSleep(3500, token);
      if (!(await quickSale(token))) break;
      await scenarioSleep(5500, token);
    }
    if (!alive()) return { ok: false, message: 'Stopped' };

    // A fresh lot: use the one in the ring if nobody has bid, else sell it and nominate the next.
    ({ auction } = await context());
    let waitMs = 3500; // the nomination line
    if (!auction?.current_player_id || auction.current_bidder_team_id) {
      const hadBids = Boolean(auction?.current_bidder_team_id);
      onStatus('Next lot…');
      if (!(await nominateNext()).ok) dataService.resetDemoData({ seededOnly: true }); // out of players: reseed, player 1 is back in the ring
      waitMs = hadBids ? 8000 : 3500;
    } else waitMs = 800;
    await scenarioSleep(waitMs, token);
    if (!alive()) return { ok: false, message: 'Stopped' };

    ({ tournament, auction } = await context());
    if (!auction?.current_player_id) return { ok: false, message: 'No player in the ring' };
    const teams = await dataService.getTeams(tournament.id);
    const sold = (await dataService.getAuctionPlayers(tournament.id)).filter(ap => ap.status === 'sold');
    const record = sold.reduce<number | null>((m, ap) => (ap.final_price != null ? Math.max(m ?? 0, ap.final_price) : m), null);
    const start = auction.current_bid;
    const sc = buildScenario(id, { startingBid: start, increment: inc, record });
    const t0 = Date.now();
    let placed = 0;
    let price = start;
    let last = '';
    for (let k = 0; k < sc.bids.length && alive(); k++) {
      const b = sc.bids[k];
      await scenarioSleep(t0 + b.at - Date.now(), token);
      if (!alive()) break;
      price = k === 0 ? start : price + Math.max(1, b.raise) * inc;
      // First choice by the script; if that team can't bid (squad full, purse) the next one does.
      for (let j = 0; j < teams.length; j++) {
        const team = teams[(b.team + j) % teams.length];
        try {
          await dataService.placeBid(tournament.id, auction.current_player_id, team.id, price);
          placed++;
          last = team.name;
          break;
        } catch {
          // try the next team
        }
      }
      onStatus(`${sc.label}: bid ${k + 1}/${sc.bids.length} at ${price}`);
    }
    if (!alive()) return { ok: false, message: 'Stopped' };
    await scenarioSleep(sc.sellAfterMs, token);
    if (!alive()) return { ok: false, message: 'Stopped' };
    const sale = await simulateSell();
    return { ok: placed > 0, message: `${sc.label}: ${placed} bids${last ? `, last ${last}` : ''}. ${sale.message}` };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  } finally {
    if (token === scenarioToken) setScenarioRunning(null);
  }
}

// ---------------------------------------------------------------------------
// Autopilot
// ---------------------------------------------------------------------------
let runToken = 0;
let running = false;
const listeners = new Set<(running: boolean) => void>();
const wakers = new Set<() => void>();

function setRunning(v: boolean) {
  if (running === v) return;
  running = v;
  listeners.forEach(l => l(v));
}

/** Sleep that resolves early when autopilot stops. */
function sleep(ms: number): Promise<void> {
  return new Promise(resolve => {
    const t = setTimeout(done, ms);
    function done() {
      clearTimeout(t);
      wakers.delete(done);
      resolve();
    }
    wakers.add(done);
  });
}

export const AUTOPILOT_TIMING = {
  introMs: 2500,
  ceremonyMs: 5500,
  bidGapMs: [700, 1800] as [number, number],
  burstGapMs: 300,
  bidsPerPlayer: [3, 8] as [number, number],
  unsoldChance: 1 / 7,
};

export function isAutopilotRunning() {
  return running;
}

export function onAutopilotChange(cb: (running: boolean) => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

// Single driver across tabs: only the tab holding this lock runs the loop; the others wait.
const LOCK_KEY = 'tinker_autopilot_lock';
const LOCK_TTL_MS = 6000;
const tabId = Math.random().toString(36).slice(2);
let heartbeat: ReturnType<typeof setInterval> | null = null;

type Lock = { id: string; ts: number; vis?: boolean };

function readLock(): Lock | null {
  try {
    const raw = localStorage.getItem(LOCK_KEY);
    return raw ? (JSON.parse(raw) as Lock) : null;
  } catch {
    return null;
  }
}

const tabVisible = () => typeof document === 'undefined' || document.visibilityState === 'visible';

/**
 * Claim the driver lock if it is free, stale or already ours, or if this tab is visible and the
 * current driver is hidden (background tabs get their timers throttled, so they make poor drivers).
 */
function holdLock(): boolean {
  const lock = readLock();
  const vis = tabVisible();
  const free = !lock || lock.id === tabId || Date.now() - lock.ts >= LOCK_TTL_MS;
  if (!free && !(vis && lock && lock.vis === false)) return false;
  try {
    localStorage.setItem(LOCK_KEY, JSON.stringify({ id: tabId, ts: Date.now(), vis }));
  } catch {
    return true; // storage unavailable: behave as a single tab
  }
  return true;
}

function releaseLock() {
  if (readLock()?.id === tabId) {
    try {
      localStorage.removeItem(LOCK_KEY);
    } catch {
      // ignore
    }
  }
}

if (typeof window !== 'undefined') window.addEventListener('pagehide', releaseLock);

// Autopilot is one shared switch for every open auction tab (localStorage flag). Each tab that
// joins runs the loop, but only the lock holder acts, preferring the tab you are looking at.
const AUTO_KEY = 'tinker_autopilot_on';

export function isAutopilotEnabled(): boolean {
  try {
    return localStorage.getItem(AUTO_KEY) === '1';
  } catch {
    return running;
  }
}

/** Set when someone switches the autopilot off, so the public demo does not restart it. */
const OFF_KEY = 'tinker_autopilot_off';

export function wasAutopilotTurnedOff(): boolean {
  try {
    return localStorage.getItem(OFF_KEY) === '1';
  } catch {
    return false;
  }
}

export function setAutopilotEnabled(on: boolean) {
  try {
    if (on) {
      localStorage.setItem(AUTO_KEY, '1');
      localStorage.removeItem(OFF_KEY);
    } else {
      localStorage.removeItem(AUTO_KEY);
      localStorage.setItem(OFF_KEY, '1');
    }
  } catch {
    // ignore
  }
  if (on) startAutopilot();
  else stopAutopilot();
}

/** Join the shared autopilot from this tab (call on mount; returns a cleanup). */
export function joinAutopilot(): () => void {
  if (!isDemoMode() || typeof window === 'undefined') return () => {};
  if (isAutopilotEnabled()) startAutopilot();
  const onStorage = (e: StorageEvent) => {
    if (e.key !== AUTO_KEY) return;
    if (e.newValue === '1') startAutopilot();
    else stopAutopilot();
  };
  const onVisibility = () => {
    if (running && tabVisible()) holdLock();
  };
  window.addEventListener('storage', onStorage);
  document.addEventListener('visibilitychange', onVisibility);
  return () => {
    window.removeEventListener('storage', onStorage);
    document.removeEventListener('visibilitychange', onVisibility);
    stopAutopilot();
  };
}

export function startAutopilot() {
  if (!isDemoMode() || running) return;
  const token = ++runToken;
  setRunning(true);
  if (heartbeat) clearInterval(heartbeat);
  heartbeat = setInterval(() => {
    if (readLock()?.id === tabId) holdLock();
  }, 2000);
  void loop(token).catch(err => {
    console.error('Autopilot stopped', err);
    if (token === runToken) setRunning(false);
  });
}

export function stopAutopilot() {
  runToken++;
  setRunning(false);
  if (heartbeat) clearInterval(heartbeat);
  heartbeat = null;
  releaseLock();
  [...wakers].forEach(w => w());
}

async function loop(token: number) {
  const alive = () => token === runToken;
  const T = AUTOPILOT_TIMING;
  main: while (alive()) {
    if (!holdLock()) {
      // Another tab is driving the demo; this tab just follows. Check again shortly.
      await sleep(2000);
      continue;
    }
    const c = await context();
    const { tournament, auction } = c;
    if (!alive()) return;
    // The randomiser round, squad reveal, done, a finished auction and the tournament stages
    // (draws, matches) belong to the admin: the autopilot waits.
    if (autopilotShouldWait(c)) {
      await sleep(2000);
      continue;
    }
    if (auction && auction.status !== 'active' && auction.current_player_id) {
      await dataService.updateAuctionStatus(tournament.id, 'active');
    }

    if (!auction?.current_player_id) {
      if (autopilotShouldWait(await context())) continue; // the admin moved on meanwhile
      const pool = await dataService.getAuctionPlayers(tournament.id);
      if (!pool.some(ap => ap.status === 'upcoming')) {
        dataService.resetDemoData({ seededOnly: true }); // reseed the demo tournament (created ones stay): player 1 is back in the ring
      } else {
        await nominateNext();
      }
      await sleep(T.introMs);
      continue;
    }

    // Player in the ring: either goes unsold with no bids, or 3–8 bids then sold.
    const alreadyBid = Boolean(auction.current_bidder_team_id);
    if (!alreadyBid && Math.random() < T.unsoldChance) {
      await sleep(rand(1500, 2500));
      if (!alive()) return;
      if (!holdLock()) continue main;
      await simulateUnsold();
      await sleep(T.ceremonyMs);
      continue;
    }

    const target = randInt(T.bidsPerPlayer[0], T.bidsPerPlayer[1]);
    let placed = 0;
    while (placed < target && alive()) {
      await sleep(rand(T.bidGapMs[0], T.bidGapMs[1]));
      if (!alive()) return;
      if (!holdLock()) continue main; // another tab took over driving
      const r = await simulateBid();
      if (!r.ok) break; // nobody can afford more
      placed++;
      if (placed < target && Math.random() < 0.25) {
        await sleep(T.burstGapMs);
        if (!alive()) return;
        if ((await simulateBid()).ok) placed++;
      }
    }
    if (!alive()) return;
    await sleep(rand(900, 1600)); // "going once, going twice"
    if (!alive()) return;
    if (!holdLock()) continue main;
    const sold = await simulateSell();
    if (!sold.ok) await simulateUnsold();
    await sleep(T.ceremonyMs);
  }
}
