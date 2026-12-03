/**
 * Generic S3 driver on aws4fetch's SigV4 signer. One driver for R2, AWS, B2, Wasabi, Spaces, GCS,
 * MinIO, Supabase, Hetzner, OCI, Linode, Scaleway and other S3-compatible services.
 *
 * Quirks applied (see the research report):
 * - always `service: 's3'` and an explicit region; never aws4fetch's host guessing;
 * - `allHeaders: true`, so Content-Type (and Range, Cache-Control) are signed;
 * - never sends checksum headers, Content-MD5 or ACL headers (ACL only when `aclPublicRead`);
 *   if the bucket answers AccessControlListNotSupported, retry once without it and switch it off;
 * - keys never contain spaces (validated), every request is built from scratch and re-signed;
 * - our own retry loop (default 2), `redirect: 'manual'` (3xx = error), per-request timeouts.
 */
import { AwsV4Signer } from 'aws4fetch';
import { StorageError, errorFrom } from '../errors.js';
import { parseErrorXml, xmlBlocks, xmlText } from '../xml.js';
import { PROVIDER_FACTS } from '../provider-facts.js';
import type {
  DriverCapabilities,
  DriverDeps,
  FetchLike,
  GetOptions,
  ListOptions,
  ListResult,
  ObjectMeta,
  PingResult,
  PresignedPut,
  PresignGetOptions,
  PresignPutOptions,
  PutBody,
  PutOptions,
  S3Config,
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
  sha256Hex,
  streamPutLength,
  stripEtagQuotes,
} from '../util.js';
import { exactLength, lengthMismatchError, streamRequestInit } from '../stream.js';

const BUCKET_NAME = /^[a-z0-9][a-z0-9._-]{1,254}$/i;

function amzDate(d: Date): string {
  return d.toISOString().replace(/[:-]|\.\d{3}/g, '');
}

export class S3Driver implements StorageDriver {
  readonly backendId: string;
  readonly capabilities: DriverCapabilities;
  readonly experimental: boolean;
  private readonly fetchFn: FetchLike;
  private readonly now: () => Date;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly prefix: string;
  private readonly base: URL;
  /** Base path without a trailing slash ('' for a bare origin). */
  private readonly basePath: string;
  private readonly cache = new Map<string, ArrayBuffer>();
  private acl: boolean;

  constructor(
    private readonly cfg: S3Config,
    private readonly deps: DriverDeps = {},
  ) {
    let base: URL;
    try {
      base = new URL(cfg.endpoint);
    } catch {
      throw new StorageError({ code: 'misconfig', hint: 'endpoint_invalid', op: 'config' });
    }
    if (base.protocol !== 'https:' && !(deps.allowInsecureHttp && base.protocol === 'http:')) {
      throw new StorageError({ code: 'misconfig', hint: 'endpoint_not_https', op: 'config' });
    }
    if (base.username || base.password) {
      throw new StorageError({ code: 'misconfig', hint: 'endpoint_has_credentials', op: 'config' });
    }
    if (!BUCKET_NAME.test(cfg.bucket) || cfg.bucket.includes('/')) {
      throw new StorageError({ code: 'misconfig', hint: 'no_such_bucket', hintParams: { bucket: cfg.bucket }, op: 'config' });
    }
    if (!cfg.region) throw new StorageError({ code: 'misconfig', hint: 'wrong_region', op: 'config' });
    if (!cfg.accessKeyId || !cfg.secretAccessKey) {
      throw new StorageError({ code: 'auth', hint: 'invalid_access_key', op: 'config' });
    }
    base.search = '';
    base.hash = '';
    this.basePath = base.pathname.replace(/\/+$/, '');
    this.base = base;
    this.prefix = normalizePrefix(cfg.keyPrefix);
    this.acl = !!cfg.aclPublicRead;
    this.fetchFn = resolveFetch(deps.fetch);
    this.now = deps.now ?? (() => new Date());
    this.sleep = deps.sleep ?? defaultSleep;
    const facts = PROVIDER_FACTS[cfg.provider];
    this.backendId = `s3:${cfg.provider}`;
    this.experimental = facts.experimental;
    this.capabilities = {
      presignGet: true,
      presignPut: true,
      publicUrl: !!cfg.publicBaseUrl,
      copy: false,
      bucketCorsApi: facts.bucketCorsApi,
      rangeGet: true,
    };
  }

  /** Whether uploads currently send `x-amz-acl: public-read` (it can switch off at runtime). */
  get aclPublicRead(): boolean {
    return this.acl;
  }

  // ----------------------------------------------------------------------------------- URLs

  private objectUrl(fullKey: string): URL {
    const path = encodeKeyPath(fullKey);
    const u = new URL(this.base.href);
    if (this.cfg.addressing === 'virtual') {
      u.hostname = `${this.cfg.bucket}.${u.hostname}`;
      u.pathname = `${this.basePath}/${path}`;
    } else {
      u.pathname = `${this.basePath}/${encodeURIComponent(this.cfg.bucket)}/${path}`;
    }
    return u;
  }

  private bucketUrl(): URL {
    const u = new URL(this.base.href);
    if (this.cfg.addressing === 'virtual') {
      u.hostname = `${this.cfg.bucket}.${u.hostname}`;
      u.pathname = `${this.basePath}/`;
    } else {
      u.pathname = `${this.basePath}/${encodeURIComponent(this.cfg.bucket)}`;
    }
    return u;
  }

  private full(key: string): string {
    return this.prefix + key;
  }

  // -------------------------------------------------------------------------------- signing

  private async sign(
    method: string,
    url: URL,
    headers: Record<string, string>,
    opts: { signQuery?: boolean; datetime?: Date } = {},
  ): Promise<{ url: string; headers: Headers }> {
    const signer = new AwsV4Signer({
      method,
      url: url.toString(),
      headers,
      accessKeyId: this.cfg.accessKeyId,
      secretAccessKey: this.cfg.secretAccessKey,
      service: 's3',
      region: this.cfg.region,
      cache: this.cache,
      datetime: amzDate(opts.datetime ?? this.now()),
      signQuery: opts.signQuery,
      allHeaders: true,
    });
    const signed = await signer.sign();
    return { url: signed.url.toString(), headers: signed.headers };
  }

  private async send(
    op: string,
    method: string,
    url: URL,
    headers: Record<string, string>,
    body?: Uint8Array<ArrayBuffer>,
    timeoutMs?: number,
  ): Promise<Response> {
    return sendWithRetry(
      async () => {
        const signed = await this.sign(method, url, headers);
        return { url: signed.url, init: { method, headers: signed.headers, body: body ?? null } };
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
    let parsed: ReturnType<typeof parseErrorXml> = {};
    if (readBody && res.status !== 304) {
      try {
        parsed = parseErrorXml(await readCappedText(res));
      } catch {
        parsed = {};
      }
    } else {
      await res.body?.cancel().catch(() => {});
    }
    throw errorFrom({
      status: res.status,
      providerCode: parsed.code,
      region: parsed.region ?? res.headers.get('x-amz-bucket-region') ?? undefined,
      redirectEndpoint: parsed.endpoint,
      bucket: this.cfg.bucket,
      provider: this.cfg.provider,
      op,
    });
  }

  // ----------------------------------------------------------------------------- operations

  async put(key: string, body: PutBody, options: PutOptions): Promise<ObjectMeta> {
    assertValidKey(key, 'put');
    if (!options?.contentType) throw new StorageError({ code: 'invalid', hint: 'invalid_request', op: 'put' });
    const max = this.cfg.maxObjectBytes ?? DEFAULT_MAX_OBJECT_BYTES;
    const streamLength = streamPutLength(body, options.contentLength, max);
    // With x-amz-acl the request may have to go twice (AccessControlListNotSupported), which a
    // stream cannot: that one provider setting (Spaces) buffers.
    if (streamLength !== null && !this.acl) return this.putStream(key, body as ReadableStream<Uint8Array>, streamLength, options);
    const bytes = await bufferPutBody(body, max, options.contentLength);
    const payloadHash = this.cfg.payloadSigning === 'unsigned' ? 'UNSIGNED-PAYLOAD' : await sha256Hex(bytes);
    const url = this.objectUrl(this.full(key));
    const attempt = async (withAcl: boolean) => {
      const headers: Record<string, string> = {
        'content-type': options.contentType,
        'x-amz-content-sha256': payloadHash,
      };
      if (options.cacheControl) headers['cache-control'] = options.cacheControl;
      if (withAcl) headers['x-amz-acl'] = 'public-read';
      return this.send('put', 'PUT', url, headers, bytes);
    };
    let res = await attempt(this.acl);
    if (!res.ok && this.acl && res.status === 400) {
      const text = await readCappedText(res).catch(() => '');
      if (parseErrorXml(text).code === 'AccessControlListNotSupported') {
        this.acl = false;
        this.deps.onEvent?.({ type: 'acl_disabled', reason: 'AccessControlListNotSupported' });
        res = await attempt(false);
      } else {
        throw errorFrom({ status: 400, providerCode: parseErrorXml(text).code, provider: this.cfg.provider, op: 'put' });
      }
    }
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

  /**
   * Streaming put: `UNSIGNED-PAYLOAD` (the body cannot be hashed without buffering it), a known
   * `Content-Length`, one attempt (a stream cannot be replayed).
   */
  private async putStream(key: string, body: ReadableStream<Uint8Array>, length: number, options: PutOptions): Promise<ObjectMeta> {
    const url = this.objectUrl(this.full(key));
    const headers: Record<string, string> = { 'content-type': options.contentType, 'x-amz-content-sha256': 'UNSIGNED-PAYLOAD' };
    if (options.cacheControl) headers['cache-control'] = options.cacheControl;
    const exact = exactLength(body, length, 'put');
    let res: Response;
    try {
      res = await sendWithRetry(
        async () => {
          const signed = await this.sign('PUT', url, headers);
          return { url: signed.url, init: streamRequestInit('PUT', signed.headers, exact.stream, length) };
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
      // Stored, yet the source misbehaved (cannot happen with a known length): do not keep it.
      await this.delete(key).catch(() => {});
      throw e;
    }
    return {
      key,
      size: length,
      etag: stripEtagQuotes(res.headers.get('etag')),
      contentType: options.contentType,
      cacheControl: options.cacheControl,
    };
  }

  async get(key: string, options?: GetOptions): Promise<StoredObject | null> {
    assertValidKey(key, 'get');
    const headers: Record<string, string> = {};
    if (options?.range) {
      const { offset, length } = options.range;
      if (!Number.isInteger(offset) || offset < 0 || (length !== undefined && (!Number.isInteger(length) || length < 1))) {
        throw new StorageError({ code: 'invalid', hint: 'invalid_request', op: 'get' });
      }
      headers.range = `bytes=${offset}-${length !== undefined ? offset + length - 1 : ''}`;
    }
    const res = await this.send('get', 'GET', this.objectUrl(this.full(key)), headers);
    if (res.status === 404) {
      const parsed = parseErrorXml(await readCappedText(res).catch(() => ''));
      if (parsed.code && parsed.code !== 'NoSuchKey') {
        throw errorFrom({ status: 404, providerCode: parsed.code, bucket: this.cfg.bucket, provider: this.cfg.provider, op: 'get' });
      }
      return null;
    }
    if (res.status === 416) {
      await res.body?.cancel().catch(() => {});
      throw new StorageError({ code: 'invalid', hint: 'invalid_request', status: 416, op: 'get' });
    }
    if (!res.ok) return this.fail(res, 'get');
    const bytes = new Uint8Array(await res.arrayBuffer());
    const meta = this.metaFromHeaders(key, res.headers, bytes.byteLength);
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
    const res = await this.send('head', 'HEAD', this.objectUrl(this.full(key)), {});
    if (res.status === 404) return null;
    if (!res.ok) return this.fail(res, 'head', false);
    return this.metaFromHeaders(key, res.headers);
  }

  async delete(key: string): Promise<void> {
    assertValidKey(key, 'delete');
    const res = await this.send('delete', 'DELETE', this.objectUrl(this.full(key)), {});
    if (res.ok || res.status === 404) {
      if (res.status === 404) {
        const parsed = parseErrorXml(await readCappedText(res).catch(() => ''));
        if (parsed.code && parsed.code !== 'NoSuchKey') {
          throw errorFrom({ status: 404, providerCode: parsed.code, bucket: this.cfg.bucket, provider: this.cfg.provider, op: 'delete' });
        }
      } else {
        await res.body?.cancel().catch(() => {});
      }
      return;
    }
    return this.fail(res, 'delete');
  }

  async list(prefix: string, options?: ListOptions): Promise<ListResult> {
    assertValidPrefix(prefix, 'list');
    const limit = Math.max(1, Math.min(1000, options?.limit ?? 1000));
    const url = this.bucketUrl();
    url.searchParams.set('list-type', '2');
    url.searchParams.set('max-keys', String(limit));
    url.searchParams.set('prefix', this.full(prefix));
    if (options?.cursor) url.searchParams.set('continuation-token', options.cursor);
    // URLSearchParams encodes spaces as '+'; keys can't contain spaces, but encode %20 anyway.
    url.search = url.search.replace(/\+/g, '%20');
    const res = await this.send('list', 'GET', url, {});
    if (!res.ok) return this.fail(res, 'list');
    const xml = await readCappedText(res, 4 * 1024 * 1024);
    const objects: ObjectMeta[] = xmlBlocks(xml, 'Contents').map((block) => {
      const fullKey = xmlText(block, 'Key') ?? '';
      const lm = xmlText(block, 'LastModified');
      return {
        key: fullKey.startsWith(this.prefix) ? fullKey.slice(this.prefix.length) : fullKey,
        size: Number(xmlText(block, 'Size') ?? 0),
        etag: stripEtagQuotes(xmlText(block, 'ETag')),
        lastModified: lm ? new Date(lm) : undefined,
      };
    });
    const truncated = xmlText(xml, 'IsTruncated') === 'true';
    const next = xmlText(xml, 'NextContinuationToken');
    return { objects, cursor: truncated && next ? next : undefined };
  }

  async presignGet(key: string, options: PresignGetOptions): Promise<string> {
    assertValidKey(key, 'presignGet');
    assertExpiry(options.expiresIn, 'presignGet');
    const url = this.objectUrl(this.full(key));
    url.searchParams.set('X-Amz-Expires', String(options.expiresIn));
    const signed = await this.sign('GET', url, {}, { signQuery: true, datetime: options.signAt });
    return signed.url;
  }

  async presignPut(key: string, options: PresignPutOptions): Promise<PresignedPut> {
    assertValidKey(key, 'presignPut');
    assertExpiry(options.expiresIn, 'presignPut');
    if (!options.contentType) throw new StorageError({ code: 'invalid', hint: 'invalid_request', op: 'presignPut' });
    const url = this.objectUrl(this.full(key));
    url.searchParams.set('X-Amz-Expires', String(options.expiresIn));
    const headers: Record<string, string> = { 'content-type': options.contentType };
    // The ACL header must be signed or Spaces answers SignatureDoesNotMatch / a CORS error.
    if (this.acl) headers['x-amz-acl'] = 'public-read';
    const signAt = options.signAt ?? this.now();
    const signed = await this.sign('PUT', url, headers, { signQuery: true, datetime: signAt });
    return {
      url: signed.url,
      method: 'PUT',
      headers,
      expiresAt: new Date(signAt.getTime() + options.expiresIn * 1000),
    };
  }

  publicUrl(key: string): string | null {
    if (!this.cfg.publicBaseUrl) return null;
    assertValidKey(key, 'publicUrl');
    return `${this.cfg.publicBaseUrl.replace(/\/+$/, '')}/${encodeKeyPath(this.full(key))}`;
  }

  async ping(timeoutMs?: number): Promise<PingResult> {
    const res = await this.send('ping', 'HEAD', this.bucketUrl(), {}, undefined, timeoutMs ?? 8000);
    await res.body?.cancel().catch(() => {});
    return { status: res.status, region: res.headers.get('x-amz-bucket-region') ?? undefined };
  }

  /** Safe description: never serialise credentials. */
  toJSON(): Record<string, unknown> {
    return {
      backendId: this.backendId,
      provider: this.cfg.provider,
      endpoint: this.cfg.endpoint,
      region: this.cfg.region,
      bucket: this.cfg.bucket,
      keyPrefix: this.prefix,
      capabilities: this.capabilities,
    };
  }

  [Symbol.for('nodejs.util.inspect.custom')](): Record<string, unknown> {
    return this.toJSON();
  }

  private metaFromHeaders(key: string, h: Headers, knownSize?: number): ObjectMeta {
    const range = h.get('content-range');
    const total = range ? Number(range.split('/')[1]) : NaN;
    const size = Number.isFinite(total) ? total : knownSize ?? Number(h.get('content-length') ?? 0);
    const lm = h.get('last-modified');
    return {
      key,
      size,
      etag: stripEtagQuotes(h.get('etag')),
      contentType: h.get('content-type') ?? undefined,
      cacheControl: h.get('cache-control') ?? undefined,
      lastModified: lm ? new Date(lm) : undefined,
    };
  }
}

export function createS3Driver(cfg: S3Config, deps?: DriverDeps): S3Driver {
  return new S3Driver(cfg, deps);
}
