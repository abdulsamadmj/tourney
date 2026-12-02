/**
 * Fake Azure Blob service for the EXPERIMENTAL Azure driver. It checks container SAS tokens
 * (signature value and `se=` expiry), Shared Key signatures and blob SAS signatures. The Shared Key
 * and blob SAS checks reuse the driver's own string-to-sign functions, so they prove consistency,
 * not correctness against real Azure: that still needs a live test.
 */
import { createHash } from 'node:crypto';
import { blobSasStringToSign, hmacSha256Base64, sharedKeyStringToSign } from '../../src/drivers/azure.js';

export interface FakeAzureOptions {
  accountName: string;
  container: string;
  /** Exact `sig` value a valid container SAS carries. */
  sasSig?: string;
  /** Base64 account key for Shared Key and blob SAS. */
  accountKey?: string;
  now?: () => Date;
}

interface Blob {
  bytes: Buffer;
  contentType: string;
  cacheControl?: string;
  etag: string;
  lastModified: Date;
}

function err(status: number, code: string): Response {
  return new Response(`<?xml version="1.0" encoding="utf-8"?><Error><Code>${code}</Code><Message>fake</Message></Error>`, {
    status,
    headers: { 'x-ms-error-code': code, 'content-type': 'application/xml' },
  });
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export class FakeAzure {
  readonly blobs = new Map<string, Blob>();
  readonly requests: { method: string; url: string; headers: Record<string, string> }[] = [];

  constructor(readonly opts: FakeAzureOptions) {}

  readonly fetch = async (input: Request | string | URL, init?: RequestInit): Promise<Response> => {
    const req = input instanceof Request && !init ? input : new Request(input, init);
    return this.handle(req);
  };

  private now() {
    return this.opts.now?.() ?? new Date();
  }

  async handle(req: Request): Promise<Response> {
    const url = new URL(req.url);
    this.requests.push({ method: req.method, url: req.url, headers: Object.fromEntries(req.headers.entries()) });
    if (url.hostname !== `${this.opts.accountName}.blob.core.windows.net`) return err(400, 'InvalidUri');
    const body = req.method === 'PUT' ? Buffer.from(await req.arrayBuffer()) : Buffer.alloc(0);
    const [, container = '', ...rest] = url.pathname.split('/');
    const blobName = rest.map(decodeURIComponent).join('/');

    // ---- auth
    const sig = url.searchParams.get('sig');
    const authHeader = req.headers.get('authorization');
    if (sig && url.searchParams.get('sr') === 'b') {
      if (!this.opts.accountKey || req.method !== 'GET') return err(403, 'AuthorizationPermissionMismatch');
      const expected = await hmacSha256Base64(
        this.opts.accountKey,
        blobSasStringToSign({
          permissions: url.searchParams.get('sp') ?? '',
          start: url.searchParams.get('st') ?? undefined,
          expiry: url.searchParams.get('se') ?? '',
          accountName: this.opts.accountName,
          container,
          blob: blobName,
          protocol: url.searchParams.get('spr') ?? '',
          version: url.searchParams.get('sv') ?? '',
        }),
      );
      if (expected !== sig) return err(403, 'AuthenticationFailed');
      if (new Date(url.searchParams.get('se') ?? 0).getTime() < this.now().getTime()) return err(403, 'AuthenticationFailed');
    } else if (sig) {
      if (sig !== this.opts.sasSig) return err(403, 'AuthenticationFailed');
      if (new Date(url.searchParams.get('se') ?? 0).getTime() < this.now().getTime()) return err(403, 'AuthenticationFailed');
    } else if (authHeader?.startsWith('SharedKey ')) {
      if (!this.opts.accountKey) return err(403, 'AuthenticationFailed');
      const sts = sharedKeyStringToSign(req.method, url, req.headers, this.opts.accountName, body.length);
      const expected = `SharedKey ${this.opts.accountName}:${await hmacSha256Base64(this.opts.accountKey, sts)}`;
      if (authHeader !== expected) return err(403, 'AuthenticationFailed');
    } else {
      return err(401, 'NoAuthenticationInformation');
    }
    if (!req.headers.get('x-ms-version') && !sig) return err(400, 'MissingRequiredHeader');
    if (container !== this.opts.container) return err(404, 'ContainerNotFound');

    // ---- container ops
    if (!blobName) {
      if (req.method === 'GET' && url.searchParams.get('restype') === 'container' && url.searchParams.get('comp') === 'list') {
        const prefix = url.searchParams.get('prefix') ?? '';
        const max = Number(url.searchParams.get('maxresults') ?? 5000);
        const marker = url.searchParams.get('marker') ?? '';
        const names = [...this.blobs.keys()].filter((n) => n.startsWith(prefix) && n > marker).sort();
        const page = names.slice(0, max);
        const next = names.length > max ? page[page.length - 1]! : '';
        const items = page
          .map((n) => {
            const b = this.blobs.get(n)!;
            return `<Blob><Name>${esc(n)}</Name><Properties><Last-Modified>${b.lastModified.toUTCString()}</Last-Modified><Etag>${b.etag}</Etag><Content-Length>${b.bytes.length}</Content-Length><Content-Type>${esc(b.contentType)}</Content-Type><BlobType>BlockBlob</BlobType></Properties></Blob>`;
          })
          .join('');
        return new Response(
          `<?xml version="1.0" encoding="utf-8"?><EnumerationResults ContainerName="${this.opts.container}"><Prefix>${esc(prefix)}</Prefix><MaxResults>${max}</MaxResults><Blobs>${items}</Blobs><NextMarker>${esc(next)}</NextMarker></EnumerationResults>`,
          { status: 200, headers: { 'content-type': 'application/xml' } },
        );
      }
      return err(400, 'InvalidQueryParameterValue');
    }

    // ---- blob ops
    switch (req.method) {
      case 'PUT': {
        if (req.headers.get('x-ms-blob-type') !== 'BlockBlob') return err(400, 'MissingRequiredHeader');
        const etag = `"0x${createHash('md5').update(body).digest('hex').slice(0, 15).toUpperCase()}"`;
        this.blobs.set(blobName, {
          bytes: body,
          contentType: req.headers.get('content-type') ?? 'application/octet-stream',
          cacheControl: req.headers.get('x-ms-blob-cache-control') ?? undefined,
          etag,
          lastModified: this.now(),
        });
        return new Response(null, { status: 201, headers: { etag } });
      }
      case 'GET':
      case 'HEAD': {
        const b = this.blobs.get(blobName);
        if (!b) return req.method === 'HEAD' ? new Response(null, { status: 404, headers: { 'x-ms-error-code': 'BlobNotFound' } }) : err(404, 'BlobNotFound');
        const h: Record<string, string> = { 'content-type': b.contentType, etag: b.etag, 'last-modified': b.lastModified.toUTCString() };
        if (b.cacheControl) h['cache-control'] = b.cacheControl;
        const range = req.headers.get('x-ms-range');
        if (range && req.method === 'GET') {
          const m = /^bytes=(\d+)-(\d*)$/.exec(range)!;
          const start = Number(m[1]);
          const end = m[2] ? Math.min(Number(m[2]), b.bytes.length - 1) : b.bytes.length - 1;
          h['content-range'] = `bytes ${start}-${end}/${b.bytes.length}`;
          return new Response(new Uint8Array(b.bytes.subarray(start, end + 1)), { status: 206, headers: h });
        }
        h['content-length'] = String(b.bytes.length);
        return new Response(req.method === 'HEAD' ? null : new Uint8Array(b.bytes), { status: 200, headers: h });
      }
      case 'DELETE':
        if (!this.blobs.delete(blobName)) return err(404, 'BlobNotFound');
        return new Response(null, { status: 202 });
      default:
        return err(405, 'UnsupportedHttpVerb');
    }
  }
}
