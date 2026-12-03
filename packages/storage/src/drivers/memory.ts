/**
 * In-memory driver: the reference implementation of the contract and the fake for app tests.
 * Supports fault injection (`failNext`) and can serve its public URLs through `publicFetch()`.
 */
import { StorageError, type StorageErrorCode } from '../errors.js';
import type { HintKey } from '../hints.js';
import type {
  DriverCapabilities,
  GetOptions,
  ListOptions,
  ListResult,
  MemoryConfig,
  ObjectMeta,
  PresignedPut,
  PresignGetOptions,
  PresignPutOptions,
  PutBody,
  PutOptions,
  StorageDriver,
  StoredObject,
  FetchLike,
} from '../types.js';
import {
  DEFAULT_MAX_OBJECT_BYTES,
  assertExpiry,
  assertValidKey,
  assertValidPrefix,
  bufferPutBody,
  streamPutLength,
  encodeKeyPath,
  normalizePrefix,
  sha256Hex,
  storedObjectFromBytes,
} from '../util.js';
import { bufferExact } from '../stream.js';

interface Entry {
  bytes: Uint8Array<ArrayBuffer>;
  contentType: string;
  cacheControl?: string;
  etag: string;
  lastModified: Date;
}

type Op = 'put' | 'get' | 'head' | 'delete' | 'list';

export class MemoryDriver implements StorageDriver {
  readonly backendId = 'memory';
  readonly capabilities: DriverCapabilities;
  /** Raw store, keyed by full key (including the key prefix). */
  readonly store = new Map<string, Entry>();
  private readonly prefix: string;
  private readonly faults: { op: Op; error: StorageError }[] = [];
  /** Counts operations, handy for asserting a migration never deletes the source. */
  readonly calls: Record<Op, number> = { put: 0, get: 0, head: 0, delete: 0, list: 0 };

  constructor(private readonly cfg: MemoryConfig = { kind: 'memory' }) {
    this.prefix = normalizePrefix(cfg.keyPrefix);
    this.capabilities = {
      presignGet: !!cfg.fakePresign,
      presignPut: !!cfg.fakePresign,
      publicUrl: !!cfg.publicBaseUrl,
      copy: false,
      bucketCorsApi: false,
      rangeGet: true,
    };
    if (!cfg.fakePresign) {
      // Hide the optional methods so callers see the capability honestly.
      (this as { presignGet?: unknown }).presignGet = undefined;
      (this as { presignPut?: unknown }).presignPut = undefined;
    }
    if (!cfg.publicBaseUrl) (this as { publicUrl?: unknown }).publicUrl = undefined;
  }

  /** Makes the next call of `op` fail with the given code and hint. */
  failNext(op: Op, code: StorageErrorCode, hint: HintKey = 'unknown', providerCode?: string, status?: number): void {
    this.faults.push({ op, error: new StorageError({ code, hint, providerCode, status, op }) });
  }

  private maybeFail(op: Op): void {
    this.calls[op]++;
    const i = this.faults.findIndex((f) => f.op === op);
    if (i >= 0) {
      const [f] = this.faults.splice(i, 1);
      throw f!.error;
    }
  }

  async put(key: string, body: PutBody, options: PutOptions): Promise<ObjectMeta> {
    assertValidKey(key, 'put');
    if (!options?.contentType) throw new StorageError({ code: 'invalid', hint: 'invalid_request', op: 'put' });
    // Streams with a declared length are read to exactly that length (same rules as the real drivers).
    const streamLength = streamPutLength(body, options.contentLength, DEFAULT_MAX_OBJECT_BYTES);
    const bytes =
      streamLength !== null
        ? await bufferExact(body as ReadableStream<Uint8Array>, streamLength)
        : await bufferPutBody(body, DEFAULT_MAX_OBJECT_BYTES, options.contentLength);
    this.maybeFail('put');
    const etag = (await sha256Hex(bytes)).slice(0, 32);
    const entry: Entry = {
      bytes,
      contentType: options.contentType,
      cacheControl: options.cacheControl,
      etag,
      lastModified: new Date(),
    };
    this.store.set(this.prefix + key, entry);
    return this.meta(key, entry);
  }

  async get(key: string, options?: GetOptions): Promise<StoredObject | null> {
    assertValidKey(key, 'get');
    this.maybeFail('get');
    const e = this.store.get(this.prefix + key);
    if (!e) return null;
    let bytes = e.bytes;
    if (options?.range) {
      const { offset, length } = options.range;
      if (offset < 0 || offset >= Math.max(1, e.bytes.byteLength)) {
        throw new StorageError({ code: 'invalid', hint: 'invalid_request', status: 416, op: 'get' });
      }
      bytes = e.bytes.slice(offset, length !== undefined ? offset + length : undefined);
    }
    return storedObjectFromBytes(this.meta(key, e), bytes);
  }

  async head(key: string): Promise<ObjectMeta | null> {
    assertValidKey(key, 'head');
    this.maybeFail('head');
    const e = this.store.get(this.prefix + key);
    return e ? this.meta(key, e) : null;
  }

  async delete(key: string): Promise<void> {
    assertValidKey(key, 'delete');
    this.maybeFail('delete');
    this.store.delete(this.prefix + key);
  }

  async list(prefix: string, options?: ListOptions): Promise<ListResult> {
    assertValidPrefix(prefix, 'list');
    this.maybeFail('list');
    const limit = Math.max(1, Math.min(1000, options?.limit ?? 1000));
    const full = this.prefix + prefix;
    const after = options?.cursor ? decodeCursor(options.cursor) : undefined;
    const keys = [...this.store.keys()].filter((k) => k.startsWith(full) && (after === undefined || k > after)).sort();
    const page = keys.slice(0, limit);
    return {
      objects: page.map((k) => this.meta(k.slice(this.prefix.length), this.store.get(k)!)),
      cursor: keys.length > limit ? encodeCursor(page[page.length - 1]!) : undefined,
    };
  }

  async presignGet(key: string, options: PresignGetOptions): Promise<string> {
    assertValidKey(key, 'presignGet');
    assertExpiry(options.expiresIn, 'presignGet');
    return `memory://get/${encodeKeyPath(this.prefix + key)}?expires=${options.expiresIn}`;
  }

  async presignPut(key: string, options: PresignPutOptions): Promise<PresignedPut> {
    assertValidKey(key, 'presignPut');
    assertExpiry(options.expiresIn, 'presignPut');
    const signAt = options.signAt ?? new Date();
    return {
      url: `memory://put/${encodeKeyPath(this.prefix + key)}`,
      method: 'PUT',
      headers: { 'content-type': options.contentType },
      expiresAt: new Date(signAt.getTime() + options.expiresIn * 1000),
    };
  }

  publicUrl(key: string): string | null {
    if (!this.cfg.publicBaseUrl) return null;
    assertValidKey(key, 'publicUrl');
    return `${this.cfg.publicBaseUrl.replace(/\/+$/, '')}/${encodeKeyPath(this.prefix + key)}`;
  }

  /**
   * A fetch that serves this driver's public URLs (anonymous GET), for testing the public probe.
   * `mode: 'private'` answers 403 like a private bucket would.
   */
  publicFetch(mode: 'public' | 'private' = 'public'): FetchLike {
    return async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const base = (this.cfg.publicBaseUrl ?? '').replace(/\/+$/, '');
      if (!base || !url.startsWith(`${base}/`)) return new Response('not found', { status: 404 });
      if (mode === 'private') return new Response('<Error><Code>AccessDenied</Code></Error>', { status: 403 });
      const fullKey = url
        .slice(base.length + 1)
        .split('/')
        .map(decodeURIComponent)
        .join('/');
      const e = this.store.get(fullKey);
      if (!e) return new Response('not found', { status: 404 });
      return new Response(e.bytes.slice(), { status: 200, headers: { 'content-type': e.contentType } });
    };
  }

  private meta(key: string, e: Entry): ObjectMeta {
    return {
      key,
      size: e.bytes.byteLength,
      etag: e.etag,
      contentType: e.contentType,
      cacheControl: e.cacheControl,
      lastModified: e.lastModified,
    };
  }
}

function encodeCursor(key: string): string {
  return btoa(String.fromCharCode(...new TextEncoder().encode(key)));
}

function decodeCursor(cursor: string): string {
  try {
    return new TextDecoder().decode(Uint8Array.from(atob(cursor), (c) => c.charCodeAt(0)));
  } catch {
    throw new StorageError({ code: 'invalid', hint: 'invalid_request', op: 'list' });
  }
}

export function createMemoryDriver(cfg?: Omit<MemoryConfig, 'kind'>): MemoryDriver {
  return new MemoryDriver({ kind: 'memory', ...cfg });
}
