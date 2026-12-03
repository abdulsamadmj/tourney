/**
 * Port picking for the few tests that bind a real port. This Mac is shared with other sessions:
 * only 4880–4889 are ours, each is checked with `lsof` and a trial bind first, and 8000, 8081, 4321
 * and 5432 are never touched.
 */
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:net';

/** STORAGE_TEST_PORTS=<from>-<to> moves the range (e.g. a session that was handed other ports). */
const fromEnv = /^(\d{4,5})-(\d{4,5})$/.exec(process.env.STORAGE_TEST_PORTS ?? '');
export const PORT_RANGE = (fromEnv ? [Number(fromEnv[1]), Number(fromEnv[2])] : [4880, 4889]) as readonly [number, number];
const reserved = new Set<number>();

function lsofBusy(port: number): boolean {
  try {
    const out = execFileSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return out.trim().length > 0;
  } catch {
    // lsof exits 1 when nothing matches (free), or is missing (fall back to the trial bind).
    return false;
  }
}

function canBind(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const s = createServer();
    s.once('error', () => resolve(false));
    s.listen(port, '127.0.0.1', () => s.close(() => resolve(true)));
  });
}

/** First free port in PORT_RANGE (default 4880–4889) not already handed out in this process. */
export async function pickPort(): Promise<number> {
  for (let p = PORT_RANGE[0]; p <= PORT_RANGE[1]; p++) {
    if (reserved.has(p)) continue;
    if (lsofBusy(p)) continue;
    if (!(await canBind(p))) continue;
    reserved.add(p);
    return p;
  }
  throw new Error(`No free port in ${PORT_RANGE[0]}–${PORT_RANGE[1]}`);
}

export function releasePort(port: number): void {
  reserved.delete(port);
}
