/**
 * Settings > Malayalam commentary > Upload clip library: the folder made by
 * `scripts/narration/sync.ts --bundle` goes up with the owner's session (clips, then the manifest).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/backend', () => ({ BACKEND: 'cloudflare', resolveBackend: () => 'cloudflare' }));

const { uploadClipBundle } = await import('@/lib/cloudflare/narration');

const K1 = 'a'.repeat(40);
const K2 = 'b'.repeat(40);
const manifest = {
  version: 1,
  lang: 'ml',
  voice: 'v',
  enabled: false,
  credit: '',
  generatedAt: '2026-12-05T00:00:00Z',
  clips: [
    { key: K1, text: 'x', ref: 'calm', file: `ml/${K1}.opus`, ms: 900 },
    { key: K2, text: 'y', ref: 'calm', file: `ml/${K2}.opus`, ms: 800 },
  ],
};
const file = (name: string, body: string) => ({ name, path: `bundle/${name}`, blob: new Blob([body]) });

let calls: { method: string; url: string; type: string | null }[] = [];
beforeEach(() => {
  calls = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    calls.push({ method: String(init.method), url, type: headers.get('content-type') });
    if (url.includes('/clips/')) return new Response(JSON.stringify({ stored: !url.includes(K2) }), { status: url.includes(K2) ? 200 : 201 });
    return new Response(JSON.stringify({ clips: 2, enabled: false }), { status: 200 });
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('uploadClipBundle', () => {
  it('uploads every listed clip as Ogg, then the manifest; counts new and already stored', async () => {
    const progress: number[] = [];
    const r = await uploadClipBundle('t1', [file('manifest.json', JSON.stringify(manifest)), file(`${K1}.opus`, 'o1'), file(`${K2}.opus`, 'o2'), file('notes.txt', 'n')], d => progress.push(d));
    expect(r).toEqual({ clips: 2, uploaded: 1, skipped: 1 });
    expect(calls.slice(0, 2).every(c => c.method === 'PUT' && c.url.includes('/api/admin/narration/t1/clips/') && c.type === 'audio/ogg')).toBe(true);
    expect(calls[2]).toMatchObject({ method: 'PUT', url: '/api/admin/narration/t1/manifest', type: 'application/json' });
    expect(progress.at(-1)).toBe(2);
  });

  it('refuses a folder without manifest.json or with a missing clip, before uploading anything', async () => {
    await expect(uploadClipBundle('t1', [file(`${K1}.opus`, 'o1')])).rejects.toThrow(/manifest\.json/);
    await expect(uploadClipBundle('t1', [file('manifest.json', JSON.stringify(manifest)), file(`${K1}.opus`, 'o1')])).rejects.toThrow(new RegExp(K2));
    expect(calls).toHaveLength(0);
  });
});
