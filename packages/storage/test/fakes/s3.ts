/**
 * A tiny, strict fake S3 service: the S3 subset the driver uses, with real SigV4 verification
 * (header and presigned), plus the "lowest common denominator" rules from the report:
 * checksum / Content-MD5 headers are refused like R2 and Supabase do (501 NotImplemented), and
 * ACL headers are refused like ACL-less AWS buckets (400 AccessControlListNotSupported).
 *
 * Use `fake.fetch` as an injected fetch (in-process), or `startFakeS3Server` for real HTTP.
 */
import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { computeSignature, parseAuthorization, sha256hex } from './sigv4.js';
import { pickPort } from '../ports.js';

export type Perm = 'read' | 'write' | 'delete' | 'list';

export interface FakeS3Options {
  region: string;
  credentials: Record<string, { secret: string; perms?: Perm[] }>;
  buckets: string[];
  /** Host suffix for virtual-hosted requests, e.g. `s3.fake.test` (bucket.s3.fake.test). */
  virtualHostSuffix?: string;
  /** Base path before the bucket, e.g. `/storage/v1/s3`. */
  basePath?: string;
  /** Accept `x-amz-acl` (DigitalOcean Spaces). Default false. */
  acceptAcl?: boolean;
  /** CORS: origins allowed by the preflight. Default none (preflight fails). */
  corsOrigins?: string[];
  now?: () => Date;
}

interface Obj {
  bytes: Buffer;
  contentType: string;
  cacheControl?: string;
  etag: string;
  lastModified: Date;
  acl?: string;
}

export interface RecordedRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
}

function xmlError(status: number, code: string, extra = ''): Response {
  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>fake</Message>${extra}<RequestId>fake</RequestId></Error>`,
    { status, headers: { 'content-type': 'application/xml' } },
  );
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function parseAmzDate(s: string): Date | null {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(s);
  return m ? new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!)) : null;
}

export class FakeS3 {
  readonly buckets = new Map<string, Map<string, Obj>>();
  readonly requests: RecordedRequest[] = [];

  readonly opts: FakeS3Options;

  // A plain field, not a parameter property: the e2e suite runs this file under erasable-only TS.
  constructor(opts: FakeS3Options) {
    this.opts = opts;
    for (const b of opts.buckets) this.buckets.set(b, new Map());
  }

  /** In-process fetch: pass as `deps.fetch`. */
  readonly fetch = async (input: Request | string | URL, init?: RequestInit): Promise<Response> => {
    const req = input instanceof Request && !init ? input : new Request(input, init);
    if (init?.signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
    return this.handle(req);
  };

  private now(): Date {
    return this.opts.now?.() ?? new Date();
  }

  async handle(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const headers = req.headers;
    this.requests.push({ method: req.method, url: req.url, headers: Object.fromEntries(headers.entries()) });
    const rawPath = url.pathname;
    const rawQuery = url.search.slice(1);
    const host = url.host;
    const body = req.method === 'GET' || req.method === 'HEAD' ? Buffer.alloc(0) : Buffer.from(await req.arrayBuffer());

    // Route: virtual-hosted or path-style, under an optional base path.
    let bucket: string;
    let key: string;
    let path = rawPath;
    const base = this.opts.basePath ?? '';
    if (base) {
      if (!path.startsWith(base)) return xmlError(404, 'NoSuchBucket');
      path = path.slice(base.length);
    }
    const suffix = this.opts.virtualHostSuffix;
    if (suffix && url.hostname.endsWith(`.${suffix}`)) {
      bucket = url.hostname.slice(0, -(suffix.length + 1));
      key = path.replace(/^\//, '');
    } else {
      const [, b = '', ...rest] = path.split('/');
      bucket = decodeURIComponent(b);
      key = rest.join('/');
    }
    key = key
      .split('/')
      .map((s) => decodeURIComponent(s))
      .join('/');

    if (req.method === 'OPTIONS') return this.preflight(req);

    // ---- authentication
    const presigned = url.searchParams.has('X-Amz-Signature');
    let accessKeyId: string;
    let perms: Perm[];
    if (presigned) {
      const cred = url.searchParams.get('X-Amz-Credential') ?? '';
      const [ak = '', date = '', region = '', service = ''] = cred.split('/');
      const amzDate = url.searchParams.get('X-Amz-Date') ?? '';
      const expires = Number(url.searchParams.get('X-Amz-Expires') ?? 'NaN');
      const user = this.opts.credentials[ak];
      if (!user) return xmlError(403, 'InvalidAccessKeyId');
      if (region !== this.opts.region) return xmlError(400, 'AuthorizationQueryParametersError');
      if (!Number.isInteger(expires) || expires < 1 || expires > 604800) return xmlError(400, 'AuthorizationQueryParametersError');
      const signedAt = parseAmzDate(amzDate);
      if (!signedAt || amzDate.slice(0, 8) !== date) return xmlError(400, 'AuthorizationQueryParametersError');
      if (this.now().getTime() > signedAt.getTime() + expires * 1000) return xmlError(403, 'AccessDenied', '<Detail>Request has expired</Detail>');
      const signedHeaders = (url.searchParams.get('X-Amz-SignedHeaders') ?? '').split(';');
      const { signature } = computeSignature({
        method: req.method,
        rawPath,
        rawQuery,
        headers,
        host,
        signedHeaders,
        payloadHash: 'UNSIGNED-PAYLOAD',
        amzDate,
        region,
        service,
        secret: user.secret,
        excludeQuery: ['X-Amz-Signature'],
      });
      if (signature !== url.searchParams.get('X-Amz-Signature') || service !== 's3') return xmlError(403, 'SignatureDoesNotMatch');
      accessKeyId = ak;
      perms = user.perms ?? ['read', 'write', 'delete', 'list'];
    } else {
      const auth = parseAuthorization(headers.get('authorization') ?? '');
      if (!auth) return xmlError(403, 'AccessDenied');
      const user = this.opts.credentials[auth.accessKeyId];
      if (!user) return xmlError(403, 'InvalidAccessKeyId');
      if (auth.region !== this.opts.region) {
        return xmlError(400, 'AuthorizationHeaderMalformed', `<Region>${this.opts.region}</Region>`);
      }
      const amzDate = headers.get('x-amz-date') ?? '';
      const signedAt = parseAmzDate(amzDate);
      if (!signedAt) return xmlError(403, 'AccessDenied');
      if (Math.abs(this.now().getTime() - signedAt.getTime()) > 15 * 60 * 1000) return xmlError(403, 'RequestTimeTooSkewed');
      const payloadHash = headers.get('x-amz-content-sha256');
      if (!payloadHash) return xmlError(400, 'InvalidRequest');
      if (!auth.signedHeaders.includes('host') || !auth.signedHeaders.includes('x-amz-date')) return xmlError(403, 'SignatureDoesNotMatch');
      if (payloadHash !== 'UNSIGNED-PAYLOAD' && payloadHash !== sha256hex(body)) return xmlError(400, 'XAmzContentSHA256Mismatch');
      const { signature } = computeSignature({
        method: req.method,
        rawPath,
        rawQuery,
        headers,
        host,
        signedHeaders: auth.signedHeaders,
        payloadHash,
        amzDate,
        region: auth.region,
        service: auth.service,
        secret: user.secret,
      });
      if (signature !== auth.signature || auth.service !== 's3') return xmlError(403, 'SignatureDoesNotMatch');
      accessKeyId = auth.accessKeyId;
      perms = user.perms ?? ['read', 'write', 'delete', 'list'];
    }
    void accessKeyId;

    // ---- lowest-common-denominator header rules
    for (const name of headers.keys()) {
      if (name.startsWith('x-amz-checksum-') || name === 'x-amz-sdk-checksum-algorithm' || name === 'content-md5') {
        return xmlError(501, 'NotImplemented', `<Header>${esc(name)}</Header>`);
      }
    }
    const acl = headers.get('x-amz-acl') ?? undefined;
    if (acl && !this.opts.acceptAcl) return xmlError(400, 'AccessControlListNotSupported');

    const objects = this.buckets.get(bucket);
    if (!objects) return xmlError(404, 'NoSuchBucket', `<BucketName>${esc(bucket)}</BucketName>`);

    // ---- bucket-level
    if (!key) {
      if (req.method === 'HEAD') return new Response(null, { status: 200, headers: { 'x-amz-bucket-region': this.opts.region } });
      if (req.method === 'GET' && url.searchParams.get('list-type') === '2') {
        if (!perms.includes('list')) return xmlError(403, 'AccessDenied');
        return this.list(bucket, objects, url.searchParams);
      }
      return xmlError(405, 'MethodNotAllowed');
    }

    // ---- object-level
    switch (req.method) {
      case 'PUT': {
        if (!perms.includes('write')) return xmlError(403, 'AccessDenied');
        const etag = createHash('md5').update(body).digest('hex');
        objects.set(key, {
          bytes: body,
          contentType: headers.get('content-type') ?? 'binary/octet-stream',
          cacheControl: headers.get('cache-control') ?? undefined,
          etag,
          lastModified: this.now(),
          acl,
        });
        return new Response(null, { status: 200, headers: { etag: `"${etag}"` } });
      }
      case 'GET':
      case 'HEAD': {
        if (!perms.includes('read')) return xmlError(403, 'AccessDenied');
        const o = objects.get(key);
        if (!o) return req.method === 'HEAD' ? new Response(null, { status: 404 }) : xmlError(404, 'NoSuchKey');
        const h: Record<string, string> = {
          'content-type': o.contentType,
          etag: `"${o.etag}"`,
          'last-modified': o.lastModified.toUTCString(),
          'accept-ranges': 'bytes',
        };
        if (o.cacheControl) h['cache-control'] = o.cacheControl;
        const range = headers.get('range');
        if (range && req.method === 'GET') {
          const m = /^bytes=(\d+)-(\d*)$/.exec(range);
          if (!m) return xmlError(416, 'InvalidRange');
          const start = Number(m[1]);
          const end = m[2] ? Math.min(Number(m[2]), o.bytes.length - 1) : o.bytes.length - 1;
          if (start >= o.bytes.length) return xmlError(416, 'InvalidRange');
          h['content-range'] = `bytes ${start}-${end}/${o.bytes.length}`;
          return new Response(new Uint8Array(o.bytes.subarray(start, end + 1)), { status: 206, headers: h });
        }
        h['content-length'] = String(o.bytes.length);
        return new Response(req.method === 'HEAD' ? null : new Uint8Array(o.bytes), { status: 200, headers: h });
      }
      case 'DELETE':
        if (!perms.includes('delete')) return xmlError(403, 'AccessDenied');
        objects.delete(key);
        return new Response(null, { status: 204 });
      default:
        return xmlError(405, 'MethodNotAllowed');
    }
  }

  private list(bucket: string, objects: Map<string, Obj>, q: URLSearchParams): Response {
    const prefix = q.get('prefix') ?? '';
    const max = Math.min(1000, Number(q.get('max-keys') ?? 1000));
    const after = q.get('continuation-token') ? Buffer.from(q.get('continuation-token')!, 'base64url').toString() : q.get('start-after') ?? '';
    const keys = [...objects.keys()].filter((k) => k.startsWith(prefix) && k > after).sort();
    const page = keys.slice(0, max);
    const truncated = keys.length > max;
    const contents = page
      .map((k) => {
        const o = objects.get(k)!;
        return `<Contents><Key>${esc(k)}</Key><LastModified>${o.lastModified.toISOString()}</LastModified><ETag>&quot;${o.etag}&quot;</ETag><Size>${o.bytes.length}</Size><StorageClass>STANDARD</StorageClass></Contents>`;
      })
      .join('');
    const next = truncated ? `<NextContinuationToken>${Buffer.from(page[page.length - 1]!).toString('base64url')}</NextContinuationToken>` : '';
    return new Response(
      `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>${esc(bucket)}</Name><Prefix>${esc(prefix)}</Prefix><KeyCount>${page.length}</KeyCount><MaxKeys>${max}</MaxKeys><IsTruncated>${truncated}</IsTruncated>${contents}${next}</ListBucketResult>`,
      { status: 200, headers: { 'content-type': 'application/xml' } },
    );
  }

  private preflight(req: Request): Response {
    const origin = req.headers.get('origin') ?? '';
    if (!(this.opts.corsOrigins ?? []).includes(origin)) return new Response(null, { status: 403 });
    return new Response(null, {
      status: 200,
      headers: {
        'access-control-allow-origin': origin,
        'access-control-allow-methods': 'GET, HEAD, PUT',
        'access-control-allow-headers': req.headers.get('access-control-request-headers') ?? '',
        'access-control-max-age': '3600',
      },
    });
  }

  /** Anonymous public reads, as a public bucket at `publicBase` would serve them. */
  publicFetch(publicBase: string, bucket: string, mode: 'public' | 'private' = 'public') {
    return async (input: Request | string | URL): Promise<Response> => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const base = publicBase.replace(/\/+$/, '');
      if (!url.startsWith(`${base}/`)) return new Response('nope', { status: 404 });
      if (mode === 'private') return xmlError(403, 'AccessDenied');
      const key = url
        .slice(base.length + 1)
        .split('/')
        .map(decodeURIComponent)
        .join('/');
      const o = this.buckets.get(bucket)?.get(key);
      return o ? new Response(new Uint8Array(o.bytes), { status: 200, headers: { 'content-type': o.contentType } }) : xmlError(404, 'NoSuchKey');
    };
  }
}

// ------------------------------------------------------------------------------ HTTP server

export interface RunningServer {
  url: string;
  port: number;
  close(): Promise<void>;
}

async function toRequest(req: IncomingMessage, port: number): Promise<Request> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const headers = new Headers();
  for (let i = 0; i < req.rawHeaders.length; i += 2) headers.append(req.rawHeaders[i]!, req.rawHeaders[i + 1]!);
  const method = req.method ?? 'GET';
  const body = method === 'GET' || method === 'HEAD' ? undefined : Buffer.concat(chunks);
  return new Request(`http://${req.headers.host ?? `127.0.0.1:${port}`}${req.url}`, { method, headers, body });
}

async function writeResponse(res: ServerResponse, r: Response): Promise<void> {
  const headers: Record<string, string> = {};
  r.headers.forEach((v, k) => (headers[k] = v));
  res.writeHead(r.status, headers);
  if (r.body) res.end(Buffer.from(await r.arrayBuffer()));
  else res.end();
}

/** Serves a FakeS3 over real HTTP on a free port in 4880–4889 (127.0.0.1 only). */
export async function startFakeS3Server(fake: FakeS3): Promise<RunningServer> {
  const port = await pickPort();
  const server: Server = createServer((req, res) => {
    toRequest(req, port)
      .then((r) => fake.handle(r))
      .then((r) => writeResponse(res, r))
      .catch(() => {
        res.writeHead(500);
        res.end();
      });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve());
  });
  return {
    url: `http://127.0.0.1:${port}`,
    port,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
