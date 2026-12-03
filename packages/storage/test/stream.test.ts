/**
 * Streaming helpers (src/stream.ts) on the portable path (Node: no FixedLengthStream). The Workers
 * path (native FixedLengthStream pipes) runs in the app's API tests (`npm run test:api`).
 */
import { describe, expect, it } from 'vitest';
import { StorageError, bufferExact, exactLength, hasNativeFixedLength, peekStream, teeExact } from '../src/index.js';

function streamOf(...chunks: number[][]): ReadableStream<Uint8Array> {
  let i = 0;
  return new ReadableStream<Uint8Array>({
    pull(c) {
      if (i === chunks.length) return c.close();
      c.enqueue(new Uint8Array(chunks[i++]!));
    },
  });
}

async function readAll(s: ReadableStream<Uint8Array>): Promise<number[]> {
  const out: number[] = [];
  const r = s.getReader();
  for (;;) {
    const { done, value } = await r.read();
    if (done) return out;
    out.push(...value);
  }
}

const hintOf = async (p: Promise<unknown>) => {
  const e = await p.then(() => null, (x: unknown) => x);
  expect(e).toBeInstanceOf(StorageError);
  return (e as StorageError).hint;
};

describe('stream helpers (portable path)', () => {
  it('runs without FixedLengthStream here', () => {
    expect(hasNativeFixedLength()).toBe(false);
  });

  it('exactLength passes exactly the declared bytes', async () => {
    const ex = exactLength(streamOf([1, 2], [3], [4, 5, 6]), 6);
    expect(await readAll(ex.stream)).toEqual([1, 2, 3, 4, 5, 6]);
    await expect(ex.done).resolves.toBeUndefined();
    expect(ex.sourceFailed()).toBe(false);
  });

  it('exactLength errors a longer or shorter source', async () => {
    const long = exactLength(streamOf([1, 2], [3, 4]), 3);
    await expect(readAll(long.stream)).rejects.toBeInstanceOf(StorageError);
    expect(await hintOf(long.done)).toBe('upload_length_mismatch');
    expect(long.sourceFailed()).toBe(true);

    const short = exactLength(streamOf([1, 2]), 3);
    await expect(readAll(short.stream)).rejects.toBeInstanceOf(StorageError);
    expect(await hintOf(short.done)).toBe('upload_length_mismatch');
    expect(short.sourceFailed()).toBe(true);
  });

  it('peekStream reads only until the head is long enough, then replays everything once', async () => {
    let pulls = 0;
    const chunks = [[1, 2, 3], [4, 5], [6], [7, 8, 9]];
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        if (pulls === chunks.length) return c.close();
        c.enqueue(new Uint8Array(chunks[pulls++]!));
      },
    }, { highWaterMark: 0 });
    const p = await peekStream(body, 4);
    expect([...p.head]).toEqual([1, 2, 3, 4, 5]);
    expect(pulls).toBe(2);
    const ex = p.resume(9);
    expect(await readAll(ex.stream)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    await expect(ex.done).resolves.toBeUndefined();
    expect(() => p.resume(9)).toThrow(StorageError);
  });

  it('peekStream on a body shorter than the head size', async () => {
    const p = await peekStream(streamOf([1, 2]), 64);
    expect([...p.head]).toEqual([1, 2]);
    const ex = p.resume(2);
    expect(await readAll(ex.stream)).toEqual([1, 2]);
    await ex.done;
  });

  it('peekStream + resume enforce the declared length', async () => {
    const p = await peekStream(streamOf([1, 2, 3], [4, 5]), 2);
    const ex = p.resume(4);
    await expect(readAll(ex.stream)).rejects.toBeInstanceOf(StorageError);
    expect(await hintOf(ex.done)).toBe('upload_length_mismatch');
  });

  it('an exact stream is not wrapped twice, and its tee branches stay exact', async () => {
    const ex = exactLength(streamOf([1, 2], [3]), 3);
    expect(exactLength(ex.stream, 3)).toBe(ex);
    expect(() => exactLength(ex.stream, 4)).toThrow(StorageError);
    const [a, b] = teeExact(ex);
    expect(exactLength(a.stream, 3)).toBe(a);
    expect(a.length).toBe(3);
    expect(await readAll(a.stream)).toEqual([1, 2, 3]);
    expect(await readAll(b.stream)).toEqual([1, 2, 3]);
    await a.done;
  });

  it('bufferExact reads exactly the declared bytes', async () => {
    expect([...(await bufferExact(streamOf([1], [2, 3]), 3))]).toEqual([1, 2, 3]);
    expect(await hintOf(bufferExact(streamOf([1], [2, 3]), 2))).toBe('upload_length_mismatch');
    expect(await hintOf(bufferExact(streamOf([1]), 2))).toBe('upload_length_mismatch');
  });
});
