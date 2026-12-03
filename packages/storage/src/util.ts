import { StorageError, errorFrom, invalidKeyError, networkKind } from './errors.js';
import type { FetchLike, PutBody, StoredObject, ObjectMeta, StorageEvent } from './types.js';
import { lengthMismatchError } from './stream.js';

export const DEFAULT_MAX_OBJECT_BYTES = 50 * 1024 * 1024;
/** Cap on control-plane (error / list) bodies we read. */
export const CONTROL_BODY_CAP = 64 * 1024;
export const MAX_PRESIGN_SECONDS = 604_800;

const encoder = new TextEncoder();

/**
 * Object keys must be boring: no whitespace or control characters (aws4fetch signs spaces in query
 * strings inconsistently), no leading slash, no `.`/`..` segments, no backslash, at most 1024 bytes.
 * `+`, `%` and unicode are allowed and must round-trip.
 */
export function assertValidKey(key: string, op: string): void {
  if (typeof key !== 'string' || key.length === 0) throw invalidKeyError(op);
  if (encoder.encode(key).length > 1024) throw invalidKeyError(op);
  // eslint-disable-next-line no-control-regex
  if (/[\s\u0000-\u001f\u007f\\]/.test(key)) throw invalidKeyError(op);
  if (key.startsWith('/')) throw invalidKeyError(op);
  if (key.split('/').some((seg) => seg === '.' || seg === '..')) throw invalidKeyError(op);
}

/** Prefixes for list() may be empty but otherwise follow the key rules. */
export function assertValidPrefix(prefix: string, op: string): void {
  if (prefix === '') return;
  assertValidKey(prefix, op);
}

/** `tourney` -> `tourney/`, `/a/b/` -> `a/b/`, '' -> ''. Rejects unsafe prefixes. */
export function normalizePrefix(prefix: string | undefined): string {
  if (!prefix) return '';
  const trimmed = prefix.trim().replace(/^\/+/, '');
  if (!trimmed) return '';
  const withSlash = trimmed.endsWith('/') ? trimmed : `${trimmed}/`;
  assertValidKey(withSlash, 'config');
  return withSlash;
}

/** RFC 3986 encoding of each path segment, keeping `/`. */
export function encodeKeyPath(key: string): string {
  return key
    .split('/')
    .map((seg) => encodeURIComponent(seg).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`))
    .join('/');
}

export function toBytes(body: ArrayBuffer | Uint8Array | string): Uint8Array<ArrayBuffer> {
  if (typeof body === 'string') return encoder.encode(body) as Uint8Array<ArrayBuffer>;
  if (body instanceof Uint8Array) return new Uint8Array(body) as Uint8Array<ArrayBuffer>;
  return new Uint8Array(body.slice(0));
}

/** Buffers any PutBody, enforcing a byte cap. */
export async function bufferBody(body: PutBody, maxBytes: number, op = 'put'): Promise<Uint8Array<ArrayBuffer>> {
  if (typeof body === 'string' || body instanceof Uint8Array || body instanceof ArrayBuffer) {
    const bytes = toBytes(body);
    if (bytes.byteLength > maxBytes) throw new StorageError({ code: 'invalid', hint: 'upload_too_large', op });
    return bytes;
  }
  const reader = (body as ReadableStream<Uint8Array>).getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new StorageError({ code: 'invalid', hint: 'upload_too_large', op });
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

function isStreamBody(body: PutBody): body is ReadableStream<Uint8Array> {
  return !(typeof body === 'string' || body instanceof Uint8Array || body instanceof ArrayBuffer);
}

/**
 * The length to stream with: `contentLength` when `body` is a ReadableStream and a length was
 * declared (a streaming put, see `PutOptions.contentLength`), else null (buffer it).
 */
export function streamPutLength(body: PutBody, contentLength: number | undefined, maxBytes: number, op = 'put'): number | null {
  if (contentLength === undefined || !isStreamBody(body)) return null;
  if (!Number.isSafeInteger(contentLength) || contentLength < 0) throw new StorageError({ code: 'invalid', hint: 'invalid_request', op });
  if (contentLength > maxBytes) {
    void body.cancel().catch(() => {});
    throw new StorageError({ code: 'invalid', hint: 'upload_too_large', op });
  }
  return contentLength;
}

/** `bufferBody`, then the `contentLength` check when one was declared. */
export async function bufferPutBody(body: PutBody, maxBytes: number, contentLength: number | undefined, op = 'put'): Promise<Uint8Array<ArrayBuffer>> {
  const bytes = await bufferBody(body, maxBytes, op);
  if (contentLength !== undefined && bytes.byteLength !== contentLength) throw lengthMismatchError(op);
  return bytes;
}

export function hex(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let out = '';
  for (const b of bytes) out += b.toString(16).padStart(2, '0');
  return out;
}

export async function sha256Hex(data: Uint8Array<ArrayBuffer> | string): Promise<string> {
  const bytes = typeof data === 'string' ? (encoder.encode(data) as Uint8Array<ArrayBuffer>) : data;
  return hex(await crypto.subtle.digest('SHA-256', bytes));
}

export function randomId(bytes = 8): string {
  const b = new Uint8Array(bytes);
  crypto.getRandomValues(b);
  return hex(b);
}

export function stripEtagQuotes(etag: string | null | undefined): string | undefined {
  if (!etag) return undefined;
  return etag.replace(/^W\//, '').replace(/^"+|"+$/g, '');
}

export function storedObjectFromBytes(meta: ObjectMeta, bytes: Uint8Array<ArrayBuffer>): StoredObject {
  return {
    ...meta,
    get body() {
      return new Blob([bytes]).stream() as ReadableStream<Uint8Array>;
    },
    arrayBuffer: async () => bytes.slice().buffer,
  };
}

/** Reads a response body as text, capped. Used for error and list XML only. */
export async function readCappedText(res: Response, cap = CONTROL_BODY_CAP): Promise<string> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > cap) {
      await reader.cancel().catch(() => {});
      throw new StorageError({ code: 'misconfig', hint: 'invalid_request', op: 'read-response' });
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.byteLength;
  }
  return new TextDecoder().decode(out);
}

export const defaultSleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Wraps the global fetch so it is always called unbound-safe (Workers throw "Illegal invocation"). */
export function resolveFetch(f: FetchLike | undefined): FetchLike {
  return f ?? ((input, init) => fetch(input, init));
}

export function assertExpiry(expiresIn: number, op: string): void {
  if (!Number.isInteger(expiresIn) || expiresIn < 1 || expiresIn > MAX_PRESIGN_SECONDS) {
    throw new StorageError({ code: 'invalid', hint: 'invalid_request', op });
  }
}

/**
 * Rounds `now` down to a window so every viewer in that window gets the same presigned URL
 * (cacheable). Pair with an expiry of at least `window + desired lifetime`.
 */
export function bucketedSignTime(now: Date, windowSeconds = 3600): Date {
  const ms = windowSeconds * 1000;
  return new Date(Math.floor(now.getTime() / ms) * ms);
}

export interface SendOptions {
  fetch: FetchLike;
  op: string;
  timeoutMs: number;
  retries: number;
  sleep: (ms: number) => Promise<void>;
  onEvent?: (e: StorageEvent) => void;
}

/**
 * Sends a request built fresh for every attempt (so each retry is re-signed), with
 * `redirect: 'manual'` and a timeout. Retries network failures, 429 and 5xx. Returns the final
 * Response (any status) or throws a network StorageError.
 */
export async function sendWithRetry(
  build: () => Promise<{ url: string; init: RequestInit }>,
  o: SendOptions,
): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= o.retries; attempt++) {
    if (attempt > 0) await o.sleep(Math.min(2000, 100 * 2 ** (attempt - 1)) * (0.5 + Math.random() / 2));
    try {
      const { url, init } = await build();
      const res = await o.fetch(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(o.timeoutMs) });
      if ((res.status >= 500 || res.status === 429) && attempt < o.retries) {
        o.onEvent?.({ type: 'retry', attempt: attempt + 1, status: res.status, op: o.op });
        await res.body?.cancel().catch(() => {});
        continue;
      }
      return res;
    } catch (e) {
      if (e instanceof StorageError) throw e;
      lastError = e;
      if (attempt < o.retries) {
        o.onEvent?.({ type: 'retry', attempt: attempt + 1, op: o.op });
        continue;
      }
    }
  }
  throw errorFrom({ network: networkKind(lastError), op: o.op });
}
