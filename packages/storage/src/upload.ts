/**
 * Upload validation for Worker-proxied uploads: magic-byte sniffing, a size cap and a content-type
 * allowlist. SVG is never allowed (it can carry script). Run it before anything is stored.
 */
import { StorageError } from './errors.js';
import type { Result } from './types.js';
import { randomId } from './util.js';

export type ImageType = 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif' | 'image/avif';

export const IMAGE_EXTENSIONS: Record<ImageType, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
};

export const DEFAULT_ALLOWED_TYPES: readonly ImageType[] = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'];
/**
 * Largest image upload, 1 MB: the one limit the Tourney Worker, its browser-side resize
 * (src/lib/media/compress.ts) and this validator share. A streamed 1 MB upload stays inside the
 * Workers Free plan's 10 ms of CPU (docs/cloudflare/FREE_TIER.md), and a 1600 px photo at WebP
 * quality 0.72 to 0.85 is 150 to 450 KB.
 */
export const DEFAULT_MAX_UPLOAD_BYTES = 1024 * 1024;
/** Bytes `sniffImageType` needs to tell the five formats apart (AVIF reads the whole ftyp box). */
export const SNIFF_BYTES = 64;

function ascii(b: Uint8Array, start: number, len: number): string {
  let s = '';
  for (let i = start; i < start + len && i < b.length; i++) s += String.fromCharCode(b[i]!);
  return s;
}

/** Detects the image type from the first bytes; null when it is not one of the five formats. */
export function sniffImageType(input: Uint8Array | ArrayBuffer): ImageType | null {
  const b = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (
    b.length >= 8 &&
    b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 &&
    b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (b.length >= 6 && (ascii(b, 0, 6) === 'GIF87a' || ascii(b, 0, 6) === 'GIF89a')) return 'image/gif';
  if (b.length >= 12 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return 'image/webp';
  // ISO-BMFF: [size][ftyp][major brand][minor version][compatible brands...]
  if (b.length >= 16 && ascii(b, 4, 4) === 'ftyp') {
    const boxSize = ((b[0]! << 24) >>> 0) + (b[1]! << 16) + (b[2]! << 8) + b[3]!;
    const end = Math.min(b.length, boxSize >= 16 ? boxSize : 16);
    const brands = [ascii(b, 8, 4)];
    for (let i = 16; i + 4 <= end; i += 4) brands.push(ascii(b, i, 4));
    if (brands.includes('avif') || brands.includes('avis')) return 'image/avif';
  }
  return null;
}

export interface UploadPolicy {
  maxBytes?: number;
  allowedTypes?: readonly ImageType[];
}

export interface ValidUpload {
  contentType: ImageType;
  extension: string;
  size: number;
}

function humanSize(n: number): string {
  return n >= 1024 * 1024 ? `${Math.round((n / (1024 * 1024)) * 10) / 10} MB` : `${Math.round(n / 1024)} KB`;
}

/**
 * Checks size, sniffed type and allowlist. `declaredType` (from the browser) must match the sniffed
 * type when given; the sniffed type is what gets stored and served.
 */
export function validateUpload(
  bytes: Uint8Array | ArrayBuffer,
  declaredType?: string | null,
  policy: UploadPolicy = {},
): Result<ValidUpload, StorageError> {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  return validateUploadHead(b, b.byteLength, declaredType, policy);
}

/**
 * The same checks for a streamed upload: `head` is the start of the body (at least `SNIFF_BYTES`
 * when the file is that long, see `peekStream`) and `size` its declared length (`Content-Length`).
 * The caller must then make sure exactly `size` bytes arrive (`peekStream(...).resume(size)`).
 */
export function validateUploadHead(
  head: Uint8Array,
  size: number,
  declaredType?: string | null,
  policy: UploadPolicy = {},
): Result<ValidUpload, StorageError> {
  const max = policy.maxBytes ?? DEFAULT_MAX_UPLOAD_BYTES;
  const allowed = policy.allowedTypes ?? DEFAULT_ALLOWED_TYPES;
  const fail = (hint: 'upload_empty' | 'upload_too_large' | 'upload_type_not_allowed' | 'upload_type_mismatch' | 'upload_length_mismatch') => ({
    ok: false as const,
    error: new StorageError({ code: 'invalid', hint, hintParams: { limit: humanSize(max) }, op: 'validate-upload' }),
  });
  if (!Number.isSafeInteger(size) || size < 0) return fail('upload_length_mismatch');
  if (size === 0) return head.byteLength === 0 ? fail('upload_empty') : fail('upload_length_mismatch');
  if (size > max) return fail('upload_too_large');
  if (head.byteLength > size || (head.byteLength < size && head.byteLength < Math.min(SNIFF_BYTES, size))) return fail('upload_length_mismatch');
  const sniffed = sniffImageType(head);
  if (!sniffed || !allowed.includes(sniffed)) return fail('upload_type_not_allowed');
  if (declaredType) {
    const declared = declaredType.split(';')[0]!.trim().toLowerCase();
    const normalised = declared === 'image/jpg' || declared === 'image/pjpeg' ? 'image/jpeg' : declared;
    if (normalised !== sniffed) return fail('upload_type_mismatch');
  }
  return { ok: true, value: { contentType: sniffed, extension: IMAGE_EXTENSIONS[sniffed], size } };
}

/**
 * Server-generated object key: `t/<tenantId>/<uuid>.<ext>`. Never accept a key from the client.
 */
export function makeObjectKey(tenantId: string, extension: string, id: string = randomUuid()): string {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(tenantId)) throw new StorageError({ code: 'invalid', hint: 'invalid_key', op: 'make-key' });
  if (!/^[a-z0-9]{1,8}$/.test(extension)) throw new StorageError({ code: 'invalid', hint: 'invalid_key', op: 'make-key' });
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new StorageError({ code: 'invalid', hint: 'invalid_key', op: 'make-key' });
  return `t/${tenantId}/${id}.${extension}`;
}

function randomUuid(): string {
  return typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : randomId(16);
}

/** Headers for serving a validated image through the Worker proxy. */
export function safeImageHeaders(contentType: ImageType): Record<string, string> {
  return {
    'content-type': contentType,
    'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'; sandbox",
    'cache-control': 'public, max-age=31536000, immutable',
  };
}
