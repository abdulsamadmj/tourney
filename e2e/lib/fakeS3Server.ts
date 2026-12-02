/**
 * The e2e suite's tenant bucket: packages/storage's strict SigV4 fake S3 over HTTP on 127.0.0.1,
 * run as its own process (bundled by lib/fakes.ts, because the fake uses TypeScript that Node's
 * type stripping cannot run). The Worker reaches it through the test-only storage loopback
 * (`https://s3.loop<port>.storage-fake.dev`, worker/storage/loopback.ts).
 *
 *   /__pub/<bucket>/<key>   anonymous read of PUBLIC buckets (the "public URL" of a photo)
 *   POST /__ctl/revoke      the owner revoked the key at the provider (every signed call: 403)
 *   POST /__ctl/restore     the key works again
 *   GET  /__ctl/objects     {bucket: [{key, size, contentType}]} (what landed in the bucket)
 *   anything else           S3 (ListObjectsV2, Put, Get, Head, Delete, ...)
 *
 * Config from argv[2] (JSON): {port, region, accessKeyId, secret, buckets, publicBuckets}.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { FakeS3 } from '../../packages/storage/test/fakes/s3.ts';

interface Config {
  port: number;
  region: string;
  accessKeyId: string;
  secret: string;
  buckets: string[];
  publicBuckets: string[];
}

const cfg = JSON.parse(process.argv[2] ?? '{}') as Config;
const credentials: Record<string, { secret: string }> = { [cfg.accessKeyId]: { secret: cfg.secret } };
const fake = new FakeS3({ region: cfg.region, credentials, buckets: cfg.buckets });
const PUBLIC = new Set(cfg.publicBuckets);

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const url = new URL(req.url ?? '/', `http://127.0.0.1:${cfg.port}`);
  const send = (r: Response) =>
    r.arrayBuffer().then(body => {
      const headers: Record<string, string> = {};
      r.headers.forEach((v, k) => (headers[k] = v));
      res.writeHead(r.status, headers);
      res.end(Buffer.from(body));
    });

  if (url.pathname === '/__ctl/revoke' && req.method === 'POST') {
    delete credentials[cfg.accessKeyId];
    return send(Response.json({ ok: true }));
  }
  if (url.pathname === '/__ctl/restore' && req.method === 'POST') {
    credentials[cfg.accessKeyId] = { secret: cfg.secret };
    return send(Response.json({ ok: true }));
  }
  if (url.pathname === '/__ctl/objects') {
    const out: Record<string, { key: string; size: number; contentType: string }[]> = {};
    for (const [name, objects] of fake.buckets) {
      out[name] = [...objects.entries()].map(([key, o]) => ({ key, size: o.bytes.byteLength, contentType: o.contentType }));
    }
    return send(Response.json(out));
  }
  if (url.pathname.startsWith('/__pub/')) {
    const [bucket = '', ...rest] = url.pathname.slice('/__pub/'.length).split('/');
    const o = PUBLIC.has(bucket) ? fake.buckets.get(bucket)?.get(rest.map(decodeURIComponent).join('/')) : undefined;
    return send(
      o
        ? new Response(new Uint8Array(o.bytes), { status: 200, headers: { 'content-type': o.contentType, 'cache-control': 'no-store' } })
        : new Response('<Error><Code>AccessDenied</Code></Error>', { status: 403, headers: { 'content-type': 'application/xml' } }),
    );
  }
  const headers = new Headers();
  for (let i = 0; i < req.rawHeaders.length; i += 2) headers.append(req.rawHeaders[i]!, req.rawHeaders[i + 1]!);
  const method = req.method ?? 'GET';
  return send(await fake.handle(new Request(url, { method, headers, body: method === 'GET' || method === 'HEAD' ? undefined : Buffer.concat(chunks) })));
}

const server = createServer((req, res) => {
  handle(req, res).catch(() => {
    res.writeHead(500);
    res.end();
  });
});
server.listen(cfg.port, '127.0.0.1', () => console.log(`fake-s3 listening on ${cfg.port}`));
process.on('SIGTERM', () => server.close(() => process.exit(0)));
