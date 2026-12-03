import { describe, expect, it } from 'vitest';
import { DEFAULT_MAX_UPLOAD_BYTES, SNIFF_BYTES, makeObjectKey, safeImageHeaders, sniffImageType, validateUpload, validateUploadHead } from '../src/index.js';

const b = (...parts: (number[] | string)[]) =>
  new Uint8Array(parts.flatMap((p) => (typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : p)));
const pad = (u: Uint8Array, n = 64) => {
  const out = new Uint8Array(Math.max(n, u.length));
  out.set(u);
  return out;
};
const ftyp = (major: string, ...compat: string[]) => {
  const size = 16 + compat.length * 4;
  return pad(b([0, 0, 0, size], 'ftyp', major, [0, 0, 0, 0], ...compat));
};

const JPEG = pad(b([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10], 'JFIF'));
const PNG = pad(b([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
const GIF87 = pad(b('GIF87a'));
const GIF89 = pad(b('GIF89a'));
const WEBP = pad(b('RIFF', [0x24, 0, 0, 0], 'WEBPVP8 '));
const AVIF = ftyp('avif', 'mif1', 'miaf');
const AVIF_COMPAT = ftyp('mif1', 'avif', 'miaf');
const AVIS = ftyp('avis', 'msf1');

describe('sniffImageType', () => {
  it.each([
    ['jpeg', JPEG, 'image/jpeg'],
    ['png', PNG, 'image/png'],
    ['gif87a', GIF87, 'image/gif'],
    ['gif89a', GIF89, 'image/gif'],
    ['webp', WEBP, 'image/webp'],
    ['avif', AVIF, 'image/avif'],
    ['avif via compatible brand', AVIF_COMPAT, 'image/avif'],
    ['avif sequence', AVIS, 'image/avif'],
  ])('%s', (_n, bytes, type) => {
    expect(sniffImageType(bytes)).toBe(type);
    expect(sniffImageType(bytes.buffer as ArrayBuffer)).toBe(type);
  });

  it.each([
    ['svg', pad(b('<svg xmlns="http://www.w3.org/2000/svg">'))],
    ['svg with BOM', pad(b([0xef, 0xbb, 0xbf], '<?xml version="1.0"?><svg/>'))],
    ['html', pad(b('<!doctype html><script>'))],
    ['heic', ftyp('heic', 'mif1', 'heic')],
    ['mp4', ftyp('isom', 'iso2', 'mp41')],
    ['RIFF wave', pad(b('RIFF', [0, 0, 0, 0], 'WAVEfmt '))],
    ['pdf', pad(b('%PDF-1.7'))],
    ['truncated png', b([0x89, 0x50, 0x4e])],
    ['two jpeg bytes', b([0xff, 0xd8])],
    ['empty', new Uint8Array(0)],
  ])('rejects %s', (_n, bytes) => {
    expect(sniffImageType(bytes)).toBeNull();
  });
});

describe('validateUpload', () => {
  it('accepts a valid image and returns the sniffed type and extension', () => {
    expect(validateUpload(PNG, 'image/png')).toEqual({ ok: true, value: { contentType: 'image/png', extension: 'png', size: 64 } });
    expect(validateUpload(JPEG, 'image/jpg')).toMatchObject({ ok: true, value: { contentType: 'image/jpeg', extension: 'jpg' } });
    expect(validateUpload(WEBP, 'image/webp; charset=binary')).toMatchObject({ ok: true });
    expect(validateUpload(AVIF)).toMatchObject({ ok: true, value: { extension: 'avif' } });
  });

  it.each([
    ['empty', new Uint8Array(0), 'image/png', {}, 'upload_empty'],
    ['too large', PNG, 'image/png', { maxBytes: 10 }, 'upload_too_large'],
    ['svg', pad(b('<svg/>')), 'image/svg+xml', {}, 'upload_type_not_allowed'],
    ['declared png, really jpeg', JPEG, 'image/png', {}, 'upload_type_mismatch'],
    ['gif not in allowlist', GIF89, 'image/gif', { allowedTypes: ['image/jpeg', 'image/png', 'image/webp'] as const }, 'upload_type_not_allowed'],
  ] as const)('rejects %s', (_n, bytes, declared, policy, hint) => {
    const r = validateUpload(bytes, declared, policy);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe('invalid');
      expect(r.error.hint).toBe(hint);
    }
  });

  it('the too-large hint names the limit (1 MB by default)', () => {
    expect(DEFAULT_MAX_UPLOAD_BYTES).toBe(1024 * 1024);
    const r = validateUpload(new Uint8Array(DEFAULT_MAX_UPLOAD_BYTES + 1).fill(0xff), 'image/jpeg');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hintText).toContain('1 MB');
    const atLimit = new Uint8Array(DEFAULT_MAX_UPLOAD_BYTES);
    atLimit.set(JPEG);
    expect(validateUpload(atLimit, 'image/jpeg')).toMatchObject({ ok: true, value: { size: DEFAULT_MAX_UPLOAD_BYTES } });
  });
});

describe('validateUploadHead (streamed uploads)', () => {
  it('accepts the first bytes of a body plus its declared size', () => {
    expect(validateUploadHead(PNG, 500_000, 'image/png')).toEqual({ ok: true, value: { contentType: 'image/png', extension: 'png', size: 500_000 } });
    expect(validateUploadHead(WEBP.slice(0, SNIFF_BYTES), 900_000, 'image/webp')).toMatchObject({ ok: true, value: { extension: 'webp' } });
    // A file shorter than SNIFF_BYTES arrives whole.
    expect(validateUploadHead(JPEG.slice(0, 20), 20, 'image/jpeg')).toMatchObject({ ok: true, value: { size: 20 } });
  });

  it.each([
    ['declared empty', new Uint8Array(0), 0, 'upload_empty'],
    ['bytes with a declared size of 0', PNG, 0, 'upload_length_mismatch'],
    ['over the cap before anything is read', PNG, DEFAULT_MAX_UPLOAD_BYTES + 1, 'upload_too_large'],
    ['a head longer than the declared size', PNG, 10, 'upload_length_mismatch'],
    ['a body that ended before the sniff bytes', PNG.slice(0, 12), 5000, 'upload_length_mismatch'],
    ['a negative size', PNG, -1, 'upload_length_mismatch'],
    ['a fractional size', PNG, 10.5, 'upload_length_mismatch'],
    ['svg', pad(b('<svg xmlns="http://www.w3.org/2000/svg"/>')), 4000, 'upload_type_not_allowed'],
  ] as const)('rejects %s', (_n, head, size, hint) => {
    const r = validateUploadHead(head, size, null);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBe(hint);
  });

  it('checks the declared type against the sniffed one', () => {
    const r = validateUploadHead(JPEG, 4000, 'image/webp');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBe('upload_type_mismatch');
  });
});

describe('keys and serving headers', () => {
  it('makes server-side keys under t/<tenant>/', () => {
    expect(makeObjectKey('tenant_1', 'webp', 'abc-123')).toBe('t/tenant_1/abc-123.webp');
    expect(makeObjectKey('tenant_1', 'png')).toMatch(/^t\/tenant_1\/[0-9a-f-]{36}\.png$/);
    for (const [t, e] of [['../x', 'png'], ['a/b', 'png'], ['ok', 'p g'], ['ok', 'svg+xml'], ['', 'png']]) {
      expect(() => makeObjectKey(t!, e!)).toThrow();
    }
  });

  it('serves with nosniff and a locked-down CSP', () => {
    expect(safeImageHeaders('image/webp')).toMatchObject({
      'content-type': 'image/webp',
      'x-content-type-options': 'nosniff',
      'content-security-policy': expect.stringContaining("default-src 'none'"),
    });
  });
});
