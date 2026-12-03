/**
 * EXPERIMENTAL Azure Blob driver (not S3). Signs with a container SAS token or Shared Key.
 *
 * Status: implemented from Microsoft's REST documentation and tested only against the in-package
 * fake (`test/fakes/azure.ts`). It has NOT been run against a real storage account, so
 * `experimental` is true and the preset tier is `experimental` until a live test passes.
 *
 * - Every PUT sends `x-ms-blob-type: BlockBlob`.
 * - presignGet mints a read-only, single-blob service SAS. It needs Shared Key auth: with a
 *   container SAS we cannot mint a narrower token and must not hand the write-capable one to
 *   browsers, so presignGet is unavailable in SAS mode.
 */
import { StorageError, errorFrom } from '../errors.js';
import { parseErrorXml, xmlBlocks, xmlText } from '../xml.js';
import type {
  AzureConfig,
  DriverCapabilities,
  DriverDeps,
  FetchLike,
  GetOptions,
  ListOptions,
  ListResult,
  ObjectMeta,
  PingResult,
  PresignGetOptions,
  PutBody,
  PutOptions,
  StorageDriver,
  StoredObject,
} from '../types.js';
import {
  DEFAULT_MAX_OBJECT_BYTES,
  assertExpiry,
  assertValidKey,
  assertValidPrefix,
  bufferPutBody,
  defaultSleep,
  encodeKeyPath,
  normalizePrefix,
  readCappedText,
  resolveFetch,
  sendWithRetry,
  streamPutLength,
  stripEtagQuotes,
} from '../util.js';
import { exactLength, lengthMismatchError, streamRequestInit } from '../stream.js';

export const AZURE_API_VERSION = '2022-11-02';
const encoder = new TextEncoder();

function b64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToB64(bytes: ArrayBuffer): string {
  let s = '';
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s);
}

export async function hmacSha256Base64(keyB64: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', b64ToBytes(keyB64), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return bytesToB64(await crypto.subtle.sign('HMAC', key, encoder.encode(message)));
}

/** `2026-12-02T10:00:00Z` (no milliseconds), the format SAS fields use. */
export function sasTime(d: Date): string {
  return d.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** Shared Key string-to-sign for the Blob service (version 2015-02-21 and later). */
export function sharedKeyStringToSign(
  method: string,
  url: URL,
  headers: Headers,
  accountName: string,
  contentLength: number,
): string {
  const h = (n: string) => headers.get(n) ?? '';
  const xms = [...headers.entries()]
    .map(([k, v]) => [k.toLowerCase(), v.trim()] as const)
    .filter(([k]) => k.startsWith('x-ms-'))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}:${v}\n`)
    .join('');
  const params = new Map<string, string[]>();
  for (const [k, v] of url.searchParams) {
    const name = k.toLowerCase();
    params.set(name, [...(params.get(name) ?? []), v]);
  }
  const query = [...params.keys()]
    .sort()
    .map((k) => `\n${k}:${params.get(k)!.sort().join(',')}`)
    .join('');
  const resource = `/${accountName}${url.pathname || '/'}${query}`;
  return [
    method.toUpperCase(),
    h('content-encoding'),
    h('content-language'),
    contentLength > 0 ? String(contentLength) : '',
    h('content-md5'),
    h('content-type'),
    h('date'),
    h('if-modified-since'),
    h('if-match'),
    h('if-none-match'),
    h('if-unmodified-since'),
    h('range'),
  ]
    .join('\n')
    .concat('\n', xms, resource);
}

/** Service SAS string-to-sign for a single blob (versions 2020-12-06 and later). */
export function blobSasStringToSign(f: {
  permissions: string;
  start?: string;
  expiry: string;
  accountName: string;
  container: string;
  blob: string;
  protocol: string;
  version: string;
}): string {
  return [
    f.permissions,
    f.start ?? '',
    f.expiry,
    `/blob/${f.accountName}/${f.container}/${f.blob}`,
    '', // signedIdentifier
    '', // signedIP
    f.protocol,
    f.version,
    'b', // signedResource
    '', // signedSnapshotTime
    '', // signedEncryptionScope
    '', // rscc
    '', // rscd
    '', // rsce
    '', // rscl
    '', // rsct
  ].join('\n');
}

/** Normalises a pasted SAS token or full Blob SAS URL to `URLSearchParams`. */
export function parseSasToken(input: string): URLSearchParams {
  const trimmed = input.trim();
  const query = trimmed.includes('?') ? trimmed.slice(trimmed.indexOf('?') + 1) : trimmed.replace(/^\?/, '');
  const params = new URLSearchParams(query);
  if (!params.get('sig')) throw new StorageError({ code: 'auth', hint: 'invalid_access_key', op: 'config' });
  return params;
}

export class AzureBlobDriver implements StorageDriver {
  readonly backendId = 'azure';
  readonly experimental = true;
  readonly capabilities: DriverCapabilities;
  private readonly fetchFn: FetchLike;
  private readonly now: () => Date;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly prefix: string;
  private readonly base: URL;
  /** Base path without a trailing slash ('' for a bare origin). */
  private readonly basePath: string;
  private readonly sas?: URLSearchParams;

  constructor(
    private readonly cfg: AzureConfig,
    private readonly deps: DriverDeps = {},
  ) {
    if (!/^[a-z0-9]{3,24}$/.test(cfg.accountName)) {
      throw new StorageError({ code: 'misconfig', hint: 'endpoint_invalid', op: 'config' });
    }
    if (!/^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])?$/.test(cfg.container)) {
      throw new StorageError({ code: 'misconfig', hint: 'no_such_bucket', hintParams: { bucket: cfg.container }, op: 'config' });
    }
    const base = new URL(cfg.endpoint ?? `https://${cfg.accountName}.blob.core.windows.net`);
    if (base.protocol !== 'https:' && !(deps.allowInsecureHttp && base.protocol === 'http:')) {
      throw new StorageError({ code: 'misconfig', hint: 'endpoint_not_https', op: 'config' });
    }
    this.basePath = base.pathname.replace(/\/+$/, '');
    base.search = '';
    this.base = base;
    if (cfg.auth.type === 'sas') this.sas = parseSasToken(cfg.auth.sasToken);
    this.prefix = normalizePrefix(cfg.keyPrefix);
    this.fetchFn = resolveFetch(deps.fetch);
    this.now = deps.now ?? (() => new Date());
    this.sleep = deps.sleep ?? defaultSleep;
    const canPresign = cfg.auth.type === 'sharedKey';
    if (!canPresign) (this as { presignGet?: unknown }).presignGet = undefined;
    if (!cfg.publicBaseUrl) (this as { publicUrl?: unknown }).publicUrl = undefined;
    this.capabilities = {
      presignGet: canPresign,
      presignPut: false,
      publicUrl: !!cfg.publicBaseUrl,
      copy: false,
      bucketCorsApi: false,
      rangeGet: true,
    };
  }

  /** Expiry (`se=`) of the configured SAS token, so the app can remind the organiser. */
  get sasExpiresAt(): Date | undefined {
    const se = this.sas?.get('se');
    if (!se) return undefined;
    const d = new Date(se);
    return Number.isNaN(d.getTime()) ? undefined : d;
  }

  private blobUrl(fullKey: string): URL {
    const u = new URL(this.base.href);
    u.pathname = `${this.basePath}/${this.cfg.container}/${encodeKeyPath(fullKey)}`;
    return u;
  }

  private containerUrl(): URL {
    const u = new URL(this.base.href);
    u.pathname = `${this.basePath}/${this.cfg.container}`;
    u.searchParams.set('restype', 'container');
    return u;
  }

  private async authorize(method: string, url: URL, headers: Headers, contentLength: number): Promise<string> {
    headers.set('x-ms-date', this.now().toUTCString());
    headers.set('x-ms-version', AZURE_API_VERSION);
    if (this.sas) {
      const u = new URL(url.href);
      for (const [k, v] of this.sas) u.searchParams.set(k, v);
      return u.toString();
    }
    const auth = this.cfg.auth as { type: 'sharedKey'; accountKey: string };
    const sts = sharedKeyStringToSign(method, url, headers, this.cfg.accountName, contentLength);
    headers.set('authorization', `SharedKey ${this.cfg.accountName}:${await hmacSha256Base64(auth.accountKey, sts)}`);
    return url.toString();
  }

  private send(op: string, method: string, url: URL, extra: Record<string, string>, body?: Uint8Array<ArrayBuffer>, timeoutMs?: number) {
    return sendWithRetry(
      async () => {
        const headers = new Headers(extra);
        const finalUrl = await this.authorize(method, url, headers, body?.byteLength ?? 0);
        return { url: finalUrl, init: { method, headers, body: body ?? null } };
      },
      {
        fetch: this.fetchFn,
        op,
        timeoutMs: timeoutMs ?? this.cfg.timeoutMs ?? 10_000,
        retries: this.cfg.retries ?? 2,
        sleep: this.sleep,
        onEvent: this.deps.onEvent,
      },
    );
  }

  private async fail(res: Response, op: string, readBody = true): Promise<never> {
    const headerCode = res.headers.get('x-ms-error-code') ?? undefined;
    let bodyCode: string | undefined;
    if (readBody) bodyCode = parseErrorXml(await readCappedText(res).catch(() => '')).code;
    else await res.body?.cancel().catch(() => {});
    const expires = this.sasExpiresAt;
    throw errorFrom({
      status: res.status,
      providerCode: headerCode ?? bodyCode,
      provider: 'azure',
      bucket: this.cfg.container,
      sasExpired: !!expires && expires.getTime() < this.now().getTime(),
      op,
    });
  }

  async put(key: string, body: PutBody, options: PutOptions): Promise<ObjectMeta> {
    assertValidKey(key, 'put');
    if (!options?.contentType) throw new StorageError({ code: 'invalid', hint: 'invalid_request', op: 'put' });
    const max = this.cfg.maxObjectBytes ?? DEFAULT_MAX_OBJECT_BYTES;
    const headers: Record<string, string> = { 'x-ms-blob-type': 'BlockBlob', 'content-type': options.contentType };
    if (options.cacheControl) headers['x-ms-blob-cache-control'] = options.cacheControl;
    const streamLength = streamPutLength(body, options.contentLength, max);
    if (streamLength !== null) return this.putStream(key, body as ReadableStream<Uint8Array>, streamLength, headers, options);
    const bytes = await bufferPutBody(body, max, options.contentLength);
    const res = await this.send('put', 'PUT', this.blobUrl(this.prefix + key), headers, bytes);
    if (!res.ok) return this.fail(res, 'put');
    await res.body?.cancel().catch(() => {});
    return {
      key,
      size: bytes.byteLength,
      etag: stripEtagQuotes(res.headers.get('etag')),
      contentType: options.contentType,
      cacheControl: options.cacheControl,
    };
  }

  /** Streaming Put Blob: a known Content-Length (signed with Shared Key), one attempt. */
  private async putStream(
    key: string,
    body: ReadableStream<Uint8Array>,
    length: number,
    extra: Record<string, string>,
    options: PutOptions,
  ): Promise<ObjectMeta> {
    const url = this.blobUrl(this.prefix + key);
    const exact = exactLength(body, length, 'put');
    let res: Response;
    try {
      res = await sendWithRetry(
        async () => {
          const headers = new Headers(extra);
          const finalUrl = await this.authorize('PUT', url, headers, length);
          return { url: finalUrl, init: streamRequestInit('PUT', headers, exact.stream, length) };
        },
        { fetch: this.fetchFn, op: 'put', timeoutMs: this.cfg.timeoutMs ?? 10_000, retries: 0, sleep: this.sleep, onEvent: this.deps.onEvent },
      );
    } catch (e) {
      if (exact.sourceFailed()) throw lengthMismatchError('put');
      throw e;
    }
    if (!res.ok) {
      if (exact.sourceFailed()) {
        await res.body?.cancel().catch(() => {});
        throw lengthMismatchError('put');
      }
      return this.fail(res, 'put');
    }
    await res.body?.cancel().catch(() => {});
    try {
      await exact.done;
    } catch (e) {
      await this.delete(key).catch(() => {});
      throw e;
    }
    return { key, size: length, etag: stripEtagQuotes(res.headers.get('etag')), contentType: options.contentType, cacheControl: options.cacheControl };
  }

  async get(key: string, options?: GetOptions): Promise<StoredObject | null> {
    assertValidKey(key, 'get');
    const headers: Record<string, string> = {};
    if (options?.range) {
      const { offset, length } = options.range;
      headers['x-ms-range'] = `bytes=${offset}-${length !== undefined ? offset + length - 1 : ''}`;
    }
    const res = await this.send('get', 'GET', this.blobUrl(this.prefix + key), headers);
    if (res.status === 404) {
      const code = res.headers.get('x-ms-error-code');
      if (code && code !== 'BlobNotFound') return this.fail(res, 'get');
      await res.body?.cancel().catch(() => {});
      return null;
    }
    if (!res.ok) return this.fail(res, 'get');
    const bytes = new Uint8Array(await res.arrayBuffer());
    const meta = this.meta(key, res.headers, bytes.byteLength);
    return {
      ...meta,
      get body() {
        return new Blob([bytes]).stream() as ReadableStream<Uint8Array>;
      },
      arrayBuffer: async () => bytes.slice().buffer,
    };
  }

  async head(key: string): Promise<ObjectMeta | null> {
    assertValidKey(key, 'head');
    const res = await this.send('head', 'HEAD', this.blobUrl(this.prefix + key), {});
    if (res.status === 404) return null;
    if (!res.ok) return this.fail(res, 'head', false);
    return this.meta(key, res.headers);
  }

  async delete(key: string): Promise<void> {
    assertValidKey(key, 'delete');
    const res = await this.send('delete', 'DELETE', this.blobUrl(this.prefix + key), {});
    if (res.ok) {
      await res.body?.cancel().catch(() => {});
      return;
    }
    if (res.status === 404) {
      const code = res.headers.get('x-ms-error-code');
      if (!code || code === 'BlobNotFound') {
        await res.body?.cancel().catch(() => {});
        return;
      }
    }
    return this.fail(res, 'delete');
  }

  async list(prefix: string, options?: ListOptions): Promise<ListResult> {
    assertValidPrefix(prefix, 'list');
    const url = this.containerUrl();
    url.searchParams.set('comp', 'list');
    url.searchParams.set('prefix', this.prefix + prefix);
    url.searchParams.set('maxresults', String(Math.max(1, Math.min(1000, options?.limit ?? 1000))));
    if (options?.cursor) url.searchParams.set('marker', options.cursor);
    const res = await this.send('list', 'GET', url, {});
    if (!res.ok) return this.fail(res, 'list');
    const xml = await readCappedText(res, 4 * 1024 * 1024);
    const objects = xmlBlocks(xml, 'Blob').map((b): ObjectMeta => {
      const name = xmlText(b, 'Name') ?? '';
      const lm = xmlText(b, 'Last-Modified');
      return {
        key: name.startsWith(this.prefix) ? name.slice(this.prefix.length) : name,
        size: Number(xmlText(b, 'Content-Length') ?? 0),
        etag: stripEtagQuotes(xmlText(b, 'Etag')),
        contentType: xmlText(b, 'Content-Type') || undefined,
        lastModified: lm ? new Date(lm) : undefined,
      };
    });
    const next = xmlText(xml, 'NextMarker');
    return { objects, cursor: next ? next : undefined };
  }

  async presignGet(key: string, options: PresignGetOptions): Promise<string> {
    assertValidKey(key, 'presignGet');
    assertExpiry(options.expiresIn, 'presignGet');
    if (this.cfg.auth.type !== 'sharedKey') {
      throw new StorageError({ code: 'unsupported', hint: 'unsupported', op: 'presignGet' });
    }
    const start = options.signAt ?? this.now();
    const fields = {
      permissions: 'r',
      start: sasTime(start),
      expiry: sasTime(new Date(start.getTime() + options.expiresIn * 1000)),
      accountName: this.cfg.accountName,
      container: this.cfg.container,
      blob: this.prefix + key,
      protocol: 'https',
      version: AZURE_API_VERSION,
    };
    const sig = await hmacSha256Base64(this.cfg.auth.accountKey, blobSasStringToSign(fields));
    const url = this.blobUrl(this.prefix + key);
    url.searchParams.set('sv', fields.version);
    url.searchParams.set('st', fields.start);
    url.searchParams.set('se', fields.expiry);
    url.searchParams.set('sr', 'b');
    url.searchParams.set('sp', 'r');
    url.searchParams.set('spr', 'https');
    url.searchParams.set('sig', sig);
    return url.toString();
  }

  publicUrl(key: string): string | null {
    if (!this.cfg.publicBaseUrl) return null;
    assertValidKey(key, 'publicUrl');
    return `${this.cfg.publicBaseUrl.replace(/\/+$/, '')}/${encodeKeyPath(this.prefix + key)}`;
  }

  /** List Blobs with maxresults=1 (a container SAS cannot read container properties). */
  async ping(timeoutMs?: number): Promise<PingResult> {
    const url = this.containerUrl();
    url.searchParams.set('comp', 'list');
    url.searchParams.set('maxresults', '1');
    const res = await this.send('ping', 'GET', url, {}, undefined, timeoutMs ?? 8000);
    await res.body?.cancel().catch(() => {});
    return { status: res.status };
  }

  /** Safe description: never serialise the SAS token or account key. */
  toJSON(): Record<string, unknown> {
    return {
      backendId: this.backendId,
      accountName: this.cfg.accountName,
      container: this.cfg.container,
      auth: this.cfg.auth.type,
      keyPrefix: this.prefix,
      capabilities: this.capabilities,
    };
  }

  [Symbol.for('nodejs.util.inspect.custom')](): Record<string, unknown> {
    return this.toJSON();
  }

  private meta(key: string, h: Headers, knownSize?: number): ObjectMeta {
    const range = h.get('content-range');
    const total = range ? Number(range.split('/')[1]) : NaN;
    const lm = h.get('last-modified');
    return {
      key,
      size: Number.isFinite(total) ? total : knownSize ?? Number(h.get('content-length') ?? 0),
      etag: stripEtagQuotes(h.get('etag')),
      contentType: h.get('content-type') ?? undefined,
      cacheControl: h.get('cache-control') ?? undefined,
      lastModified: lm ? new Date(lm) : undefined,
    };
  }
}
