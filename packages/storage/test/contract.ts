/**
 * Shared driver contract (exported as `@tourney/storage/testing`). Every driver must pass it.
 * Modelled on Flysystem's FilesystemAdapterTestCase and unstorage's testDriver: one suite, one
 * small file per backend, optional cases skipped by capability.
 *
 * Each run writes under a random prefix and deletes everything it wrote in `afterAll`.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { StorageError, classifyError } from '../src/errors.js';
import type { FetchLike, StorageDriver } from '../src/types.js';

export interface ContractFixture {
  driver: StorageDriver;
  /** Fetch that can reach presigned URLs (defaults to the global fetch). */
  fetch?: FetchLike;
  /** Wrongly configured drivers for the error-mapping cases. */
  broken?: {
    badCredentials?: () => StorageDriver;
    badBucket?: () => StorageDriver;
    badHost?: () => StorageDriver;
  };
  /** Extra teardown (stop servers). */
  dispose?: () => Promise<void>;
}

export type ContractCase =
  | 'cacheControl'
  | 'range'
  | 'presignGet'
  | 'presignPut'
  | 'errors'
  | 'specialKeys'
  | 'stream';

export interface ContractOptions {
  skip?: ContractCase[];
}

const enc = new TextEncoder();
const dec = new TextDecoder();

function rand(): string {
  return Math.random().toString(36).slice(2, 10);
}

async function bytesOf(o: { arrayBuffer(): Promise<ArrayBuffer> } | null): Promise<Uint8Array> {
  expect(o).not.toBeNull();
  return new Uint8Array(await o!.arrayBuffer());
}

export function describeDriverContract(
  name: string,
  makeFixture: () => ContractFixture | Promise<ContractFixture>,
  opts: ContractOptions = {},
): void {
  const skip = new Set(opts.skip ?? []);

  describe(`driver contract: ${name}`, () => {
    let fx: ContractFixture;
    let d: StorageDriver;
    const run = `contract-${rand()}`;
    const k = (s: string) => `${run}/${s}`;

    beforeAll(async () => {
      fx = await makeFixture();
      d = fx.driver;
    });

    afterAll(async () => {
      if (!d) return;
      // Clean up everything under the run prefix, page by page.
      let cursor: string | undefined;
      do {
        const page = await d.list(`${run}/`, { cursor, limit: 100 });
        await Promise.all(page.objects.map((o) => d.delete(o.key)));
        cursor = page.cursor;
      } while (cursor);
      const left = await d.list(`${run}/`);
      expect(left.objects).toHaveLength(0);
      await fx.dispose?.();
    });

    it('reports a backend id and capability flags', () => {
      expect(typeof d.backendId).toBe('string');
      for (const flag of ['presignGet', 'presignPut', 'publicUrl', 'copy', 'bucketCorsApi', 'rangeGet'] as const) {
        expect(typeof d.capabilities[flag]).toBe('boolean');
      }
      expect(!!d.presignGet).toBe(d.capabilities.presignGet);
      expect(!!d.presignPut).toBe(d.capabilities.presignPut);
    });

    it('round-trips bytes, size and content type', async () => {
      const body = enc.encode('hello contract');
      const meta = await d.put(k('a.txt'), body, { contentType: 'text/plain' });
      expect(meta.key).toBe(k('a.txt'));
      expect(meta.size).toBe(body.byteLength);
      const got = await d.get(k('a.txt'));
      expect(dec.decode(await bytesOf(got))).toBe('hello contract');
      expect(got!.contentType).toBe('text/plain');
      expect(got!.size).toBe(body.byteLength);
    });

    it('accepts string and ArrayBuffer bodies', async () => {
      await d.put(k('s.txt'), 'from a string', { contentType: 'text/plain' });
      expect(dec.decode(await bytesOf(await d.get(k('s.txt'))))).toBe('from a string');
      await d.put(k('ab.bin'), enc.encode('buffer').buffer as ArrayBuffer, { contentType: 'application/octet-stream' });
      expect(dec.decode(await bytesOf(await d.get(k('ab.bin'))))).toBe('buffer');
    });

    it.skipIf(skip.has('stream'))('accepts a ReadableStream body', async () => {
      const stream = new Blob([enc.encode('streamed '), enc.encode('body')]).stream() as ReadableStream<Uint8Array>;
      await d.put(k('stream.txt'), stream, { contentType: 'text/plain' });
      expect(dec.decode(await bytesOf(await d.get(k('stream.txt'))))).toBe('streamed body');
    });

    describe.skipIf(skip.has('stream'))('streaming put (ReadableStream + contentLength)', () => {
      /** `parts` chunks of `size` bytes each (distinct values), as a pull stream. */
      const chunked = (parts: number, size: number) => {
        let i = 0;
        const stream = new ReadableStream<Uint8Array>({
          pull(c) {
            if (i === parts) return c.close();
            c.enqueue(new Uint8Array(size).fill(i + 1));
            i++;
          },
        });
        const all = new Uint8Array(parts * size);
        for (let p = 0; p < parts; p++) all.fill(p + 1, p * size, (p + 1) * size);
        return { stream, all };
      };
      const expectMismatch = async (p: Promise<unknown>) => {
        const e = await p.then(() => null, (err: unknown) => err);
        expect(e).toBeInstanceOf(StorageError);
        expect((e as StorageError).code).toBe('invalid');
        expect((e as StorageError).hint).toBe('upload_length_mismatch');
      };

      it('stores a multi-chunk stream of exactly the declared length', async () => {
        const { stream, all } = chunked(5, 40 * 1024);
        const meta = await d.put(k('streamed.bin'), stream, { contentType: 'image/webp', contentLength: all.byteLength });
        expect(meta.size).toBe(all.byteLength);
        const got = await d.get(k('streamed.bin'));
        expect(await bytesOf(got)).toEqual(all);
        expect(got!.contentType).toBe('image/webp');
        expect((await d.head(k('streamed.bin')))?.size).toBe(all.byteLength);
      });

      it('refuses a stream longer than declared and stores nothing', async () => {
        const { stream, all } = chunked(4, 16 * 1024);
        await expectMismatch(d.put(k('long.bin'), stream, { contentType: 'image/png', contentLength: all.byteLength - 100 }));
        expect(await d.head(k('long.bin'))).toBeNull();
      });

      it('refuses a stream shorter than declared and stores nothing', async () => {
        const { stream, all } = chunked(2, 16 * 1024);
        await expectMismatch(d.put(k('short.bin'), stream, { contentType: 'image/png', contentLength: all.byteLength + 1 }));
        expect(await d.head(k('short.bin'))).toBeNull();
      });

      it('refuses a byte body whose contentLength is wrong', async () => {
        await expectMismatch(d.put(k('wrong-length.txt'), enc.encode('four'), { contentType: 'text/plain', contentLength: 5 }));
        expect(await d.head(k('wrong-length.txt'))).toBeNull();
      });
    });

    it('stores zero-length objects', async () => {
      await d.put(k('empty'), new Uint8Array(0), { contentType: 'application/octet-stream' });
      const head = await d.head(k('empty'));
      expect(head?.size).toBe(0);
      expect((await bytesOf(await d.get(k('empty')))).byteLength).toBe(0);
    });

    it('overwrites an existing key', async () => {
      await d.put(k('over.txt'), 'one', { contentType: 'text/plain' });
      await d.put(k('over.txt'), 'two!', { contentType: 'text/csv' });
      const got = await d.get(k('over.txt'));
      expect(dec.decode(await bytesOf(got))).toBe('two!');
      expect(got!.contentType).toBe('text/csv');
      expect((await d.head(k('over.txt')))?.size).toBe(4);
    });

    it('returns null for a missing key from get and head', async () => {
      expect(await d.get(k('nope/missing.txt'))).toBeNull();
      expect(await d.head(k('nope/missing.txt'))).toBeNull();
    });

    it('head returns size, content type and etag', async () => {
      await d.put(k('h.json'), '{"a":1}', { contentType: 'application/json' });
      const h = await d.head(k('h.json'));
      expect(h).toMatchObject({ key: k('h.json'), size: 7, contentType: 'application/json' });
      expect(h!.etag).toBeTruthy();
      expect(h!.etag).not.toMatch(/"/);
    });

    it('delete is idempotent', async () => {
      await d.put(k('del.txt'), 'x', { contentType: 'text/plain' });
      await d.delete(k('del.txt'));
      expect(await d.head(k('del.txt'))).toBeNull();
      await expect(d.delete(k('del.txt'))).resolves.toBeUndefined();
      await expect(d.delete(k('never-existed.txt'))).resolves.toBeUndefined();
    });

    it('lists only the given prefix and paginates with limit 1', async () => {
      const p = `${run}/page/`;
      await d.put(`${p}1`, '1', { contentType: 'text/plain' });
      await d.put(`${p}2`, '22', { contentType: 'text/plain' });
      await d.put(`${p}3`, '333', { contentType: 'text/plain' });
      await d.put(`${run}/pagex`, 'x', { contentType: 'text/plain' });
      const seen: string[] = [];
      let cursor: string | undefined;
      let pages = 0;
      do {
        const r = await d.list(p, { limit: 1, cursor });
        expect(r.objects.length).toBeLessThanOrEqual(1);
        seen.push(...r.objects.map((o) => o.key));
        cursor = r.cursor;
        pages++;
      } while (cursor && pages < 10);
      expect(seen.sort()).toEqual([`${p}1`, `${p}2`, `${p}3`]);
      const all = await d.list(p);
      expect(all.objects.map((o) => o.size).sort()).toEqual([1, 2, 3]);
      expect(all.cursor).toBeUndefined();
    });

    it.skipIf(skip.has('specialKeys'))('round-trips keys with +, %, unicode and punctuation', async () => {
      const keys = ['plus+sign.txt', 'per%25cent%.txt', 'ünïcødé-日本.txt', "paren(s)!'*.txt", 'eq=amp&tilde~.txt', 'deep/a/b/c.txt'];
      for (const key of keys) {
        await d.put(k(`sp/${key}`), key, { contentType: 'text/plain' });
        expect(dec.decode(await bytesOf(await d.get(k(`sp/${key}`))))).toBe(key);
      }
      const listed = (await d.list(k('sp/'))).objects.map((o) => o.key).sort();
      expect(listed).toEqual(keys.map((key) => k(`sp/${key}`)).sort());
    });

    it('rejects unsafe keys without touching storage', async () => {
      for (const bad of ['', '/leading', 'has space.txt', 'tab\there', 'a/../b', 'back\\slash', 'nl\nx']) {
        await expect(d.put(bad, 'x', { contentType: 'text/plain' })).rejects.toMatchObject({ code: 'invalid' });
        await expect(d.get(bad)).rejects.toBeInstanceOf(StorageError);
      }
    });

    it.skipIf(skip.has('cacheControl'))('round-trips Cache-Control', async () => {
      await d.put(k('cc.txt'), 'c', { contentType: 'text/plain', cacheControl: 'public, max-age=31536000, immutable' });
      expect((await d.head(k('cc.txt')))?.cacheControl).toBe('public, max-age=31536000, immutable');
    });

    it.skipIf(skip.has('range'))('reads a byte range', async () => {
      await d.put(k('range.txt'), '0123456789', { contentType: 'text/plain' });
      const part = await d.get(k('range.txt'), { range: { offset: 2, length: 3 } });
      expect(dec.decode(await bytesOf(part))).toBe('234');
      const tail = await d.get(k('range.txt'), { range: { offset: 7 } });
      expect(dec.decode(await bytesOf(tail))).toBe('789');
    });

    it('publicUrl is pure and consistent with the capability flag', () => {
      const url = d.publicUrl?.(k('pic.webp')) ?? null;
      if (d.capabilities.publicUrl) {
        expect(url).toMatch(/^https?:\/\//);
        expect(url).toContain('pic.webp');
      } else {
        expect(url).toBeNull();
      }
    });

    it.skipIf(skip.has('presignGet'))('presignGet returns a fetchable URL', async () => {
      if (!d.presignGet) return;
      await d.put(k('signed.txt'), 'signed body', { contentType: 'text/plain' });
      const url = await d.presignGet(k('signed.txt'), { expiresIn: 300 });
      const res = await (fx.fetch ?? fetch)(url);
      expect(res.status).toBe(200);
      expect(await res.text()).toBe('signed body');
      await expect(d.presignGet(k('signed.txt'), { expiresIn: 604_801 })).rejects.toMatchObject({ code: 'invalid' });
    });

    it.skipIf(skip.has('presignPut'))('presignPut accepts the signed Content-Type and refuses another', async () => {
      if (!d.presignPut) return;
      const signed = await d.presignPut(k('up.webp'), { expiresIn: 300, contentType: 'image/webp' });
      expect(signed.method).toBe('PUT');
      expect(signed.headers['content-type']).toBe('image/webp');
      const f = fx.fetch ?? fetch;
      const ok = await f(signed.url, { method: 'PUT', headers: signed.headers, body: enc.encode('RIFF....WEBP') });
      expect(ok.status).toBeLessThan(300);
      expect((await d.head(k('up.webp')))?.size).toBe(12);
      const mismatch = await f(signed.url, {
        method: 'PUT',
        headers: { ...signed.headers, 'content-type': 'image/png' },
        body: enc.encode('x'),
      });
      expect(mismatch.status).toBe(403);
      expect(classifyError(mismatch.status).code).toBe('auth');
    });

    describe.skipIf(skip.has('errors'))('error mapping', () => {
      it('bad credentials map to auth', async () => {
        const b = fx.broken?.badCredentials?.();
        if (!b) return;
        await expect(b.put(k('x.txt'), 'x', { contentType: 'text/plain' })).rejects.toMatchObject({ code: 'auth' });
      });
      it('a missing bucket maps to misconfig', async () => {
        const b = fx.broken?.badBucket?.();
        if (!b) return;
        await expect(b.list('')).rejects.toMatchObject({ code: 'misconfig' });
      });
      it('an unreachable host maps to network', async () => {
        const b = fx.broken?.badHost?.();
        if (!b) return;
        await expect(b.get(k('x.txt'))).rejects.toMatchObject({ code: 'network' });
      });
    });
  });
}
