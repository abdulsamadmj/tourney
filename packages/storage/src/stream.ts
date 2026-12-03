/**
 * Streaming uploads with a declared length, so a Worker never holds a whole file in memory.
 *
 * On Cloudflare Workers (`FixedLengthStream` exists) every pipe here runs between the runtime's own
 * streams, so the bytes never become JavaScript objects: no copies into the isolate's heap and no
 * garbage to collect. That is what keeps a 1 MB upload inside the Free plan's 10 ms of CPU. Reading
 * the same body with `arrayBuffer()` costs tens of milliseconds (buffering plus GC).
 * Elsewhere (Node, tests) the same contract is kept with a small counting TransformStream.
 *
 * Length rules: a stream that turns out longer or shorter than declared errors (so the consumer,
 * an R2 put or a fetch, fails and nothing is stored) and `done` rejects with
 * `upload_length_mismatch`.
 */
import { StorageError } from './errors.js';

type FixedLengthStreamCtor = new (expectedLength: number | bigint) => TransformStream<Uint8Array, Uint8Array>;

function fixedLengthStream(): FixedLengthStreamCtor | null {
  const C = (globalThis as { FixedLengthStream?: FixedLengthStreamCtor }).FixedLengthStream;
  return typeof C === 'function' ? C : null;
}

/** True on Cloudflare Workers (workerd): streams with a known length go straight to fetch / R2. */
export function hasNativeFixedLength(): boolean {
  return fixedLengthStream() !== null;
}

export function lengthMismatchError(op: string): StorageError {
  return new StorageError({ code: 'invalid', hint: 'upload_length_mismatch', op });
}

export interface ExactStream {
  /** The bytes, with a known length on Workers (an R2 put or a fetch sends `Content-Length`). */
  readonly stream: ReadableStream<Uint8Array>;
  /** The declared length. */
  readonly length: number;
  /**
   * Resolves once exactly the declared number of bytes went through; rejects with
   * `upload_length_mismatch` when the source was longer, shorter or failed. Already handled: an
   * unobserved rejection is never reported as unhandled.
   */
  readonly done: Promise<void>;
  /**
   * Whether the source (not the consumer) failed. Call it in the consumer's `catch`: on Workers the
   * answer is "the source failed before the consumer gave up", which tells a cut-off upload from a
   * storage outage (a storage failure cancels the stream after the consumer has already failed).
   */
  sourceFailed(): boolean;
}

/**
 * Streams this module already made exact (and their tee branches). Workers cannot pipe one
 * runtime TransformStream into another ("Inter-TransformStream pipeTo is not implemented"), and
 * there is no need to: a known-length stream (or a tee branch of one) goes to fetch / R2 as it is.
 */
const known = new WeakMap<ReadableStream<Uint8Array>, ExactStream>();

function remember(stream: ReadableStream<Uint8Array>, length: number, done: Promise<void>, sourceFailed: () => boolean): ExactStream {
  const exact: ExactStream = { stream, length, done, sourceFailed };
  known.set(stream, exact);
  return exact;
}

/**
 * `source` as a stream of exactly `length` bytes. On Workers a native pipe into a
 * `FixedLengthStream`; elsewhere a counting TransformStream. A stream that already is one (from
 * `exactLength`, `peekStream().resume` or `teeExact`) is returned as it is.
 */
export function exactLength(source: ReadableStream<Uint8Array>, length: number, op = 'put'): ExactStream {
  if (!Number.isSafeInteger(length) || length < 0) throw new StorageError({ code: 'invalid', hint: 'invalid_request', op });
  const already = known.get(source);
  if (already) {
    if (already.length !== length) throw lengthMismatchError(op);
    return already;
  }
  let failed = false;
  const FLS = fixedLengthStream();
  let readable: ReadableStream<Uint8Array>;
  let piped: Promise<void>;
  if (FLS) {
    const fls = new FLS(length);
    readable = fls.readable;
    piped = source.pipeTo(fls.writable);
  } else {
    let seen = 0;
    const counter = new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        seen += chunk.byteLength;
        if (seen > length) {
          failed = true;
          controller.error(lengthMismatchError(op));
          return;
        }
        controller.enqueue(chunk);
      },
      flush(controller) {
        if (seen !== length) {
          failed = true;
          controller.error(lengthMismatchError(op));
        }
      },
    });
    readable = counter.readable;
    piped = source.pipeTo(counter.writable);
  }
  const done = piped.then(
    () => undefined,
    () => {
      failed = true;
      throw lengthMismatchError(op);
    },
  );
  done.catch(() => {});
  return remember(readable, length, done, () => failed);
}

/**
 * Two copies of an exact stream (both still exact: on Workers tee branches keep the known length).
 * The branch nobody reads keeps what the other one read, so cancel it once it is not needed.
 */
export function teeExact(exact: ExactStream): [ExactStream, ExactStream] {
  const [a, b] = exact.stream.tee();
  return [remember(a, exact.length, exact.done, exact.sourceFailed), remember(b, exact.length, exact.done, exact.sourceFailed)];
}

/** Reads all of `source`, which must be exactly `length` bytes (the non-Workers R2 / memory path). */
export async function bufferExact(source: ReadableStream<Uint8Array>, length: number, op = 'put'): Promise<Uint8Array<ArrayBuffer>> {
  const reader = source.getReader();
  const out = new Uint8Array(length);
  let offset = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (offset + value.byteLength > length) {
        await reader.cancel().catch(() => {});
        throw lengthMismatchError(op);
      }
      out.set(value, offset);
      offset += value.byteLength;
    }
  } catch (e) {
    if (e instanceof StorageError) throw e;
    throw lengthMismatchError(op);
  }
  if (offset !== length) throw lengthMismatchError(op);
  return out;
}

export interface PeekedStream {
  /** At least the requested number of bytes from the start (fewer only when the body is shorter). */
  readonly head: Uint8Array;
  /**
   * The whole body again (head first, then the rest, never re-read), checked to be exactly
   * `length` bytes. Call it at most once, and not after `cancel`.
   */
  resume(length: number, op?: string): ExactStream;
  /** Drop the body without reading the rest (the upload was refused). */
  cancel(reason?: unknown): Promise<void>;
}

/**
 * Reads just enough of `body` to sniff its type (usually one chunk), without buffering the rest.
 * On Workers `resume` writes the head into a `FixedLengthStream` and pipes the untouched remainder
 * after it natively.
 */
export async function peekStream(body: ReadableStream<Uint8Array>, minBytes: number): Promise<PeekedStream> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let have = 0;
  let ended = false;
  while (have < minBytes) {
    const { done, value } = await reader.read();
    if (done) {
      ended = true;
      break;
    }
    if (value.byteLength === 0) continue;
    chunks.push(value);
    have += value.byteLength;
  }
  const head = chunks.length === 1 ? chunks[0]! : concat(chunks, have);
  let used = false;
  return {
    head,
    async cancel(reason?: unknown) {
      used = true;
      await reader.cancel(reason).catch(() => {});
    },
    resume(length: number, op = 'put'): ExactStream {
      if (used) throw new StorageError({ code: 'invalid', hint: 'invalid_request', op });
      used = true;
      const FLS = fixedLengthStream();
      if (FLS) {
        // Native: the head goes in through a writer, then the rest of the body is piped after it.
        reader.releaseLock();
        const fls = new FLS(length);
        let failed = false;
        const pump = (async () => {
          const writer = fls.writable.getWriter();
          try {
            for (const c of chunks) await writer.write(c);
          } catch (e) {
            await body.cancel(e).catch(() => {});
            throw e;
          } finally {
            writer.releaseLock();
          }
          await body.pipeTo(fls.writable);
        })();
        const done = pump.then(
          () => undefined,
          () => {
            failed = true;
            throw lengthMismatchError(op);
          },
        );
        done.catch(() => {});
        return remember(fls.readable, length, done, () => failed);
      }
      // Portable: a pull stream that replays the head, then reads on.
      const queue = [...chunks];
      const replay = new ReadableStream<Uint8Array>({
        async pull(controller) {
          const next = queue.shift();
          if (next) {
            controller.enqueue(next);
            return;
          }
          if (ended) {
            controller.close();
            return;
          }
          const { done, value } = await reader.read();
          if (done) controller.close();
          else controller.enqueue(value);
        },
        cancel(reason) {
          return reader.cancel(reason);
        },
      });
      return exactLength(replay, length, op);
    },
  };
}

function concat(chunks: Uint8Array[], total: number): Uint8Array {
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.byteLength;
  }
  return out;
}

/**
 * `fetch` init for a streamed body of `length` bytes. On Workers the stream already has a known
 * length (`exactLength`), so `Content-Length` is sent; elsewhere (Node's fetch) it is set
 * explicitly, with the `duplex: 'half'` Node requires for stream bodies.
 */
export function streamRequestInit(method: string, headers: Headers, body: ReadableStream<Uint8Array>, length: number): RequestInit {
  if (hasNativeFixedLength()) return { method, headers, body };
  headers.set('content-length', String(length));
  return { method, headers, body, duplex: 'half' } as RequestInit;
}
