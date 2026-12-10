/** "N watching": the live room counts open screens and pushes the count on connects and closes. */
import { describe, expect, it } from 'vitest';
import { fixtures, login } from './harness';

type Frame = { type?: string; viewers?: number };

function screen(ws: WebSocket) {
  const frames: Frame[] = [];
  ws.addEventListener('message', ev => {
    if (typeof ev.data !== 'string' || ev.data === 'pong') return;
    try {
      frames.push(JSON.parse(ev.data) as Frame);
    } catch {
      // not a frame
    }
  });
  const opened = new Promise<boolean>(ok => {
    ws.addEventListener('open', () => ok(true));
    ws.addEventListener('error', () => ok(false));
    setTimeout(() => ok(false), 10_000);
  });
  /** The latest count once `test` holds (hello or viewers frames), within `ms`. */
  const until = async (test: (n: number) => boolean, ms = 8000): Promise<number | null> => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const last = [...frames].reverse().find(f => (f.type === 'viewers' || f.type === 'hello') && typeof f.viewers === 'number');
      if (last && test(last.viewers!)) return last.viewers!;
      await new Promise(r => setTimeout(r, 100));
    }
    return null;
  };
  return { opened, until, frames };
}

describe('live viewers count', () => {
  it('hello carries the count; a second screen raises it for everyone; closing lowers it', async () => {
    const b = await login(fixtures.B);
    const path = `/api/realtime/${fixtures.TB.id}?topics=auction,matches`;
    const ws1 = b.ws(path);
    const s1 = screen(ws1);
    expect(await s1.opened).toBe(true);
    const first = await s1.until(n => n >= 1);
    expect(first).not.toBeNull();

    const ws2 = b.ws(path);
    const s2 = screen(ws2);
    expect(await s2.opened).toBe(true);
    // Both screens see one more (the debounced viewers frame reaches every socket).
    expect(await s1.until(n => n === first! + 1)).toBe(first! + 1);
    expect(await s2.until(n => n === first! + 1)).toBe(first! + 1);

    ws2.close();
    expect(await s1.until(n => n === first!)).toBe(first);
    ws1.close();
  });
});
