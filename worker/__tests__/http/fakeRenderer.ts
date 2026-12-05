/**
 * A fake Browser Run for the API tests: the Worker's link preview renderer (worker/og/renderer.ts)
 * runs with OG_RENDER_MOCK=<this base> and POSTs here instead of opening a browser.
 *
 *   POST /open     a browser session (429 "Browser time limit exceeded for today" in mode quota)
 *   POST /render   body: the card HTML, header x-og-job: "<tournamentId>:<kind>:<hash>"; answers a
 *                  1200x630 PNG (JPEG in mode jpeg) unique to the job, 500 in mode fail, after
 *                  `delayMs`
 *   POST /close    the session closed
 * Control (tests): POST /__mode {mode, delayMs}, GET /__calls, POST /__reset.
 */
import { createServer, type IncomingMessage, type Server } from 'node:http';

export type FakeRenderMode = 'ok' | 'jpeg' | 'fail' | 'quota';

export interface FakeRenderCall {
  job: string;
  tournamentId: string;
  kind: string;
  hash: string;
  at: number;
  html: string;
  status: number;
}

/** A PNG with a valid signature and IHDR (all the Worker reads), padded with a tag. */
export function fakePng(tag: string, w = 1200, h = 630): Uint8Array {
  const tagBytes = new TextEncoder().encode(tag);
  const b = new Uint8Array(64 + tagBytes.length);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, w);
  new DataView(b.buffer).setUint32(20, h);
  b.set(tagBytes, 64);
  return b;
}

export function fakeJpeg(tag: string, w = 1200, h = 630): Uint8Array {
  const head = [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 0xff, w >> 8, w & 0xff, 0x03];
  const tagBytes = new TextEncoder().encode(tag);
  const b = new Uint8Array(64 + tagBytes.length);
  b.set(head);
  b.set(tagBytes, 64);
  return b;
}

const read = (req: IncomingMessage) =>
  new Promise<string>((ok, fail) => {
    let s = '';
    req.setEncoding('utf8');
    req.on('data', c => (s += c));
    req.on('end', () => ok(s));
    req.on('error', fail);
  });

export async function startFakeRenderer(port = 0): Promise<{ base: string; close: () => Promise<void> }> {
  let mode: FakeRenderMode = 'ok';
  let delayMs = 0;
  let calls: FakeRenderCall[] = [];
  let opens = 0;
  let closes = 0;
  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const send = (status: number, body: string | Uint8Array, type = 'text/plain') => {
      res.writeHead(status, { 'content-type': type });
      res.end(body);
    };
    try {
      if (req.method === 'POST' && url.pathname === '/__mode') {
        const body = JSON.parse((await read(req)) || '{}') as { mode?: FakeRenderMode; delayMs?: number };
        mode = body.mode ?? 'ok';
        delayMs = Number(body.delayMs) || 0;
        return send(200, 'ok');
      }
      if (req.method === 'POST' && url.pathname === '/__reset') {
        mode = 'ok';
        delayMs = 0;
        calls = [];
        opens = closes = 0;
        return send(200, 'ok');
      }
      if (req.method === 'GET' && url.pathname === '/__calls') {
        return send(200, JSON.stringify({ calls: calls.map(c => ({ ...c, html: c.html.length > 20_000 ? c.html.slice(0, 20_000) : c.html })), opens, closes }), 'application/json');
      }
      if (req.method === 'POST' && url.pathname === '/open') {
        await read(req);
        if (mode === 'quota') return send(429, 'Browser time limit exceeded for today');
        opens++;
        return send(200, 'ok');
      }
      if (req.method === 'POST' && url.pathname === '/close') {
        await read(req);
        closes++;
        return send(200, 'ok');
      }
      if (req.method === 'POST' && url.pathname === '/render') {
        const html = await read(req);
        const job = String(req.headers['x-og-job'] ?? '');
        const [tournamentId = '', kind = '', hash = ''] = job.split(':');
        if (delayMs) await new Promise(r => setTimeout(r, delayMs));
        const status = mode === 'fail' ? 500 : mode === 'quota' ? 429 : 200;
        calls.push({ job, tournamentId, kind, hash, at: Date.now(), html, status });
        if (status === 500) return send(500, 'renderer crashed');
        if (status === 429) return send(429, 'Browser time limit exceeded for today');
        return mode === 'jpeg' ? send(200, fakeJpeg(job), 'image/jpeg') : send(200, fakePng(job), 'image/png');
      }
      send(404, 'not found');
    } catch (e) {
      send(500, String(e));
    }
  });
  await new Promise<void>(ok => server.listen(port, '127.0.0.1', ok));
  const addr = server.address();
  const base = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : port}`;
  return { base, close: () => new Promise<void>(ok => server.close(() => ok())) };
}
