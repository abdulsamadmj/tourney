/**
 * Fake myinstants.com for the soundboard API tests (worker/routes/soundboard.ts). Started by
 * globalSetup on its own port; the Worker gets its base URL as MYINSTANTS_BASE (honoured on
 * localhost only), so no test reaches the real site.
 *
 * Pages are built from the trimmed saved page worker/__tests__/fixtures/myinstants-search-meme.html:
 *   GET /en/search/?name=meme[&page=1]   the full page (36 instants); page >= 2: 404 (end of list)
 *   GET /en/search/?name=few             the first 3 instants
 *   GET /en/search/?name=broken          500
 *   GET /en/search/?name=<other>         404 (no results)
 *   GET /en/index/in/                    the full page (trending); /en/trending/in/?page=n: 404
 * Sounds (GET /media/sounds/<file>):
 *   faaah.mp3, <any>.mp3   a small MP3 whose bytes name the file
 *   tone.wav               a small WAV
 *   hop.mp3                302 to /media/sounds/faaah.mp3 (same host)
 *   offsite.mp3            302 to https://evil.example/x.mp3
 *   loop.mp3               302 to itself
 *   big.mp3                1.1 MB MP3 with a Content-Length
 *   stream-big.mp3         1.2 MB MP3 without a Content-Length (chunked)
 *   image.mp3              PNG bytes
 *   gone.mp3               404
 *   GET /__requests        what was received: [{ path, ua, cookie, referer, authorization }]
 *   POST /__reset          forget recorded requests
 */
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';

export interface FakeMyinstants {
  base: string;
  server: Server;
  close(): Promise<void>;
}

export interface MyinstantsRequest {
  path: string;
  ua: string | null;
  cookie: string | null;
  referer: string | null;
  authorization: string | null;
}

const PAGE = readFileSync(resolve(import.meta.dirname, '../fixtures/myinstants-search-meme.html'), 'utf8');

/** The fixture cut to its first `n` instants. */
function firstInstants(n: number): string {
  const marker = '<div class="instant">';
  let at = -1;
  for (let i = 0; i <= n; i++) {
    at = PAGE.indexOf(marker, at + 1);
    if (at < 0) return PAGE;
  }
  return `${PAGE.slice(0, at)}</div>\n</div>\n<div id="loading"></div>\n</body>\n</html>\n`;
}

/** Bytes of a fake MP3 (ID3 header, then a frame sync, then `tag`, padded to `size`). */
export function fakeMp3(tag: string, size = 0): Buffer {
  const head = Buffer.from([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0, 0xff, 0xfb, 0x90, 0x64]);
  const body = Buffer.from(tag);
  const out = Buffer.alloc(Math.max(head.length + body.length, size));
  head.copy(out);
  body.copy(out, head.length);
  return out;
}

const WAV = Buffer.concat([Buffer.from('RIFF'), Buffer.from([36, 0, 0, 0]), Buffer.from('WAVEfmt '), Buffer.alloc(24)]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);

export function startFakeMyinstants(port = 0, host = '127.0.0.1'): Promise<FakeMyinstants> {
  const recorded: MyinstantsRequest[] = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', `http://${host}`);
    const html = (status: number, body: string) => {
      res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' });
      res.end(body);
    };
    const audio = (body: Buffer, type = 'audio/mpeg') => {
      res.writeHead(200, { 'content-type': type, 'content-length': String(body.length) });
      res.end(body);
    };
    const redirect = (location: string) => {
      res.writeHead(302, { location });
      res.end();
    };
    if (req.method === 'GET' && url.pathname === '/__requests') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify(recorded));
    }
    if (req.method === 'POST' && url.pathname === '/__reset') {
      recorded.length = 0;
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end('{"ok":true}');
    }
    recorded.push({
      path: url.pathname + url.search,
      ua: req.headers['user-agent'] ?? null,
      cookie: req.headers.cookie ?? null,
      referer: req.headers.referer ?? null,
      authorization: req.headers.authorization ?? null,
    });
    const page = Number(url.searchParams.get('page') ?? '1');
    if (url.pathname === '/en/search/') {
      const name = url.searchParams.get('name') ?? '';
      if (name === 'broken') return html(500, 'oops');
      if (page > 1) return html(404, 'Not found');
      if (name === 'meme') return html(200, PAGE);
      if (name === 'few') return html(200, firstInstants(3));
      return html(404, 'No instants found');
    }
    if (url.pathname === '/en/index/in/') return html(200, PAGE);
    if (url.pathname === '/en/trending/in/') return html(404, 'Not found');
    if (url.pathname.startsWith('/media/sounds/')) {
      const file = url.pathname.slice('/media/sounds/'.length);
      switch (file) {
        case 'tone.wav':
          return audio(WAV, 'audio/wav');
        case 'hop.mp3':
          return redirect('/media/sounds/faaah.mp3');
        case 'offsite.mp3':
          return redirect('https://evil.example/x.mp3');
        case 'loop.mp3':
          return redirect('/media/sounds/loop.mp3');
        case 'big.mp3':
          return audio(fakeMp3('big', 1_100_000));
        case 'stream-big.mp3': {
          res.writeHead(200, { 'content-type': 'audio/mpeg' }); // chunked, no length
          const chunk = fakeMp3('stream', 100_000);
          for (let i = 0; i < 12; i++) res.write(chunk);
          return res.end();
        }
        case 'image.mp3':
          return audio(PNG, 'image/png');
        case 'gone.mp3':
          return html(404, 'Not found');
        default:
          if (/\.mp3$/.test(file)) return audio(fakeMp3(`sound:${file}`, 2048));
          return html(404, 'Not found');
      }
    }
    html(404, 'Not found');
  });
  return new Promise((ok, fail) => {
    server.on('error', fail);
    server.listen(port, host, () => {
      const { port: p } = server.address() as AddressInfo;
      ok({ base: `http://${host}:${p}`, server, close: () => new Promise<void>(done => server.close(() => done())) });
    });
  });
}
