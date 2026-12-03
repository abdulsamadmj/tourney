/**
 * Platform R2 through the Worker's native binding (internal subrequests, no signing). The binding
 * cannot presign, so presigning goes through an internal S3 driver when `presign` creds are given.
 */
import { StorageError } from '../errors.js';
import type {
  DriverCapabilities,
  DriverDeps,
  GetOptions,
  ListOptions,
  ListResult,
  ObjectMeta,
  PresignedPut,
  PresignGetOptions,
  PresignPutOptions,
  PutBody,
  PutOptions,
  R2BindingConfig,
  R2ObjectBodyLike,
  R2ObjectLike,
  StorageDriver,
  StoredObject,
} from '../types.js';
import {
  DEFAULT_MAX_OBJECT_BYTES,
  assertValidKey,
  assertValidPrefix,
  bufferPutBody,
  streamPutLength,
  encodeKeyPath,
  normalizePrefix,
} from '../util.js';
import { S3Driver } from './s3.js';
import { bufferExact, exactLength, hasNativeFixedLength, lengthMismatchError } from '../stream.js';

function wrap(op: string, e: unknown): StorageError {
  if (e instanceof StorageError) return e;
  // Binding errors carry no HTTP status; treat them as transient provider trouble.
  return new StorageError({ code: 'unavailable', hint: 'provider_unavailable', retryable: true, op });
}

function hasBody(o: R2ObjectLike | R2ObjectBodyLike): o is R2ObjectBodyLike {
  // Only look at arrayBuffer: touching `body` on some bindings (Miniflare's proxy) consumes it.
  return typeof (o as Partial<R2ObjectBodyLike>).arrayBuffer === 'function';
}

export class R2BindingDriver implements StorageDriver {
  readonly backendId = 'r2-binding';
  readonly capabilities: DriverCapabilities;
  private readonly prefix: string;
  private readonly presigner?: S3Driver;

  constructor(
    private readonly cfg: R2BindingConfig,
    deps: DriverDeps = {},
  ) {
    this.prefix = normalizePrefix(cfg.keyPrefix);
    if (cfg.presign) {
      const p = cfg.presign;
      const jur = p.jurisdiction ? `.${p.jurisdiction}` : '';
      this.presigner = new S3Driver(
        {
          kind: 's3',
          provider: 'r2',
          endpoint: `https://${p.accountId}${jur}.r2.cloudflarestorage.com`,
          region: 'auto',
          addressing: 'path',
          bucket: p.bucketName,
          accessKeyId: p.accessKeyId,
          secretAccessKey: p.secretAccessKey,
          keyPrefix: cfg.keyPrefix,
        },
        deps,
      );
    } else {
      (this as { presignGet?: unknown }).presignGet = undefined;
      (this as { presignPut?: unknown }).presignPut = undefined;
    }
    if (!cfg.publicBaseUrl) (this as { publicUrl?: unknown }).publicUrl = undefined;
    this.capabilities = {
      presignGet: !!this.presigner,
      presignPut: !!this.presigner,
      publicUrl: !!cfg.publicBaseUrl,
      copy: false,
      bucketCorsApi: false,
      rangeGet: true,
    };
  }

  async put(key: string, body: PutBody, options: PutOptions): Promise<ObjectMeta> {
    assertValidKey(key, 'put');
    if (!options?.contentType) throw new StorageError({ code: 'invalid', hint: 'invalid_request', op: 'put' });
    const httpMetadata = { contentType: options.contentType, ...(options.cacheControl ? { cacheControl: options.cacheControl } : {}) };
    const streamLength = streamPutLength(body, options.contentLength, DEFAULT_MAX_OBJECT_BYTES);
    if (streamLength !== null && hasNativeFixedLength()) {
      // On Workers: the binding takes a stream of known length (FixedLengthStream), never buffered.
      const exact = exactLength(body as ReadableStream<Uint8Array>, streamLength, 'put');
      let obj: R2ObjectLike | null;
      try {
        obj = await this.cfg.bucket.put(this.prefix + key, exact.stream, { httpMetadata });
      } catch (e) {
        if (exact.sourceFailed()) throw lengthMismatchError('put');
        throw wrap('put', e);
      }
      try {
        await exact.done;
      } catch (e) {
        await this.cfg.bucket.delete(this.prefix + key).catch(() => {});
        throw e;
      }
      return { key, size: streamLength, etag: obj?.etag, contentType: options.contentType, cacheControl: options.cacheControl, lastModified: obj?.uploaded };
    }
    // Elsewhere (Miniflare's Node proxy in tests) R2 needs a known length too: buffer, exactly.
    const bytes =
      streamLength !== null
        ? await bufferExact(body as ReadableStream<Uint8Array>, streamLength)
        : await bufferPutBody(body, DEFAULT_MAX_OBJECT_BYTES, options.contentLength);
    try {
      const obj = await this.cfg.bucket.put(this.prefix + key, bytes, { httpMetadata });
      return {
        key,
        size: bytes.byteLength,
        etag: obj?.etag,
        contentType: options.contentType,
        cacheControl: options.cacheControl,
        lastModified: obj?.uploaded,
      };
    } catch (e) {
      throw wrap('put', e);
    }
  }

  async get(key: string, options?: GetOptions): Promise<StoredObject | null> {
    assertValidKey(key, 'get');
    let obj: R2ObjectLike | R2ObjectBodyLike | null;
    try {
      obj = await this.cfg.bucket.get(this.prefix + key, options?.range ? { range: options.range } : undefined);
    } catch (e) {
      throw wrap('get', e);
    }
    if (!obj) return null;
    if (!hasBody(obj)) {
      // A body-less answer means a failed precondition; we never send one.
      throw new StorageError({ code: 'unknown', hint: 'unknown', op: 'get' });
    }
    const bytes = new Uint8Array(await obj.arrayBuffer());
    const meta = this.meta(key, obj);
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
    try {
      const obj = await this.cfg.bucket.head(this.prefix + key);
      return obj ? this.meta(key, obj) : null;
    } catch (e) {
      throw wrap('head', e);
    }
  }

  async delete(key: string): Promise<void> {
    assertValidKey(key, 'delete');
    try {
      await this.cfg.bucket.delete(this.prefix + key);
    } catch (e) {
      throw wrap('delete', e);
    }
  }

  async list(prefix: string, options?: ListOptions): Promise<ListResult> {
    assertValidPrefix(prefix, 'list');
    try {
      const res = await this.cfg.bucket.list({
        prefix: this.prefix + prefix,
        cursor: options?.cursor,
        limit: Math.max(1, Math.min(1000, options?.limit ?? 1000)),
        include: ['httpMetadata'],
      });
      return {
        objects: res.objects.map((o) => this.meta(o.key.slice(this.prefix.length), o)),
        cursor: res.truncated ? res.cursor : undefined,
      };
    } catch (e) {
      throw wrap('list', e);
    }
  }

  async presignGet(key: string, options: PresignGetOptions): Promise<string> {
    if (!this.presigner) throw new StorageError({ code: 'unsupported', hint: 'unsupported', op: 'presignGet' });
    return this.presigner.presignGet(key, options);
  }

  async presignPut(key: string, options: PresignPutOptions): Promise<PresignedPut> {
    if (!this.presigner) throw new StorageError({ code: 'unsupported', hint: 'unsupported', op: 'presignPut' });
    return this.presigner.presignPut(key, options);
  }

  publicUrl(key: string): string | null {
    if (!this.cfg.publicBaseUrl) return null;
    assertValidKey(key, 'publicUrl');
    return `${this.cfg.publicBaseUrl.replace(/\/+$/, '')}/${encodeKeyPath(this.prefix + key)}`;
  }

  toJSON(): Record<string, unknown> {
    return { backendId: this.backendId, keyPrefix: this.prefix, capabilities: this.capabilities };
  }

  [Symbol.for('nodejs.util.inspect.custom')](): Record<string, unknown> {
    return this.toJSON();
  }

  private meta(key: string, o: R2ObjectLike): ObjectMeta {
    return {
      key,
      size: o.size,
      etag: o.etag,
      contentType: o.httpMetadata?.contentType,
      cacheControl: o.httpMetadata?.cacheControl,
      lastModified: o.uploaded,
    };
  }
}
