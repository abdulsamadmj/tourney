/**
 * Independent SigV4 verifier for the fake S3 server, written from the AWS spec with node:crypto
 * (not aws4fetch), so signer bugs show up as SignatureDoesNotMatch instead of agreeing with
 * themselves.
 */
import { createHash, createHmac } from 'node:crypto';

export function sha256hex(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

function hmac(key: string | Buffer, data: string): Buffer {
  return createHmac('sha256', key).update(data, 'utf8').digest();
}

export function signingKey(secret: string, date: string, region: string, service: string): Buffer {
  return hmac(hmac(hmac(hmac(`AWS4${secret}`, date), region), service), 'aws4_request');
}

/** RFC 3986 encoding as SigV4 defines it (unreserved: A-Z a-z 0-9 - _ . ~). */
export function uriEncode(s: string, keepSlash = false): string {
  let out = '';
  for (const ch of new TextEncoder().encode(s)) {
    const c = String.fromCharCode(ch);
    if (/[A-Za-z0-9\-_.~]/.test(c) || (keepSlash && c === '/')) out += c;
    else out += `%${ch.toString(16).toUpperCase().padStart(2, '0')}`;
  }
  return out;
}

/** S3 canonical URI: decode the path as sent, then encode each segment once. */
export function canonicalUri(rawPath: string): string {
  return rawPath
    .split('/')
    .map((seg) => uriEncode(decodeURIComponent(seg)))
    .join('/');
}

export function canonicalQuery(rawQuery: string, exclude: string[] = []): string {
  if (!rawQuery) return '';
  const pairs = rawQuery
    .split('&')
    .filter(Boolean)
    .map((p) => {
      const i = p.indexOf('=');
      const k = decodeURIComponent((i < 0 ? p : p.slice(0, i)).replace(/\+/g, '%20'));
      const v = i < 0 ? '' : decodeURIComponent(p.slice(i + 1).replace(/\+/g, '%20'));
      return [k, v] as const;
    })
    .filter(([k]) => !exclude.includes(k))
    .map(([k, v]) => [uriEncode(k), uriEncode(v)] as const);
  pairs.sort(([a, av], [b, bv]) => (a < b ? -1 : a > b ? 1 : av < bv ? -1 : av > bv ? 1 : 0));
  return pairs.map(([k, v]) => `${k}=${v}`).join('&');
}

export interface ParsedAuth {
  accessKeyId: string;
  date: string;
  region: string;
  service: string;
  signedHeaders: string[];
  signature: string;
}

export function parseAuthorization(h: string): ParsedAuth | null {
  const m = /^AWS4-HMAC-SHA256 Credential=([^/]+)\/(\d{8})\/([^/]+)\/([^/]+)\/aws4_request, ?SignedHeaders=([^,]+), ?Signature=([0-9a-f]{64})$/.exec(h);
  if (!m) return null;
  return {
    accessKeyId: m[1]!,
    date: m[2]!,
    region: m[3]!,
    service: m[4]!,
    signedHeaders: m[5]!.split(';'),
    signature: m[6]!,
  };
}

export function computeSignature(o: {
  method: string;
  rawPath: string;
  rawQuery: string;
  headers: Headers;
  host: string;
  signedHeaders: string[];
  payloadHash: string;
  amzDate: string;
  region: string;
  service: string;
  secret: string;
  excludeQuery?: string[];
}): { signature: string; canonicalRequest: string } {
  const canonicalHeaders = o.signedHeaders
    .map((h) => `${h}:${(h === 'host' ? o.host : (o.headers.get(h) ?? '')).trim().replace(/\s+/g, ' ')}\n`)
    .join('');
  const canonicalRequest = [
    o.method,
    canonicalUri(o.rawPath),
    canonicalQuery(o.rawQuery, o.excludeQuery),
    canonicalHeaders,
    o.signedHeaders.join(';'),
    o.payloadHash,
  ].join('\n');
  const scope = `${o.amzDate.slice(0, 8)}/${o.region}/${o.service}/aws4_request`;
  const sts = ['AWS4-HMAC-SHA256', o.amzDate, scope, sha256hex(canonicalRequest)].join('\n');
  const signature = createHmac('sha256', signingKey(o.secret, o.amzDate.slice(0, 8), o.region, o.service)).update(sts).digest('hex');
  return { signature, canonicalRequest };
}
