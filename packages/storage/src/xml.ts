/**
 * Minimal, strict XML helpers for the handful of S3/Azure response shapes the drivers read.
 * Upstream XML is never returned or logged as-is: callers extract fixed fields only.
 */

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

export function decodeXml(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_m, ent: string) => {
    if (ent.startsWith('#x')) return String.fromCodePoint(parseInt(ent.slice(2), 16));
    if (ent.startsWith('#')) return String.fromCodePoint(parseInt(ent.slice(1), 10));
    return ENTITIES[ent] ?? _m;
  });
}

export function encodeXml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&${({ '&': 'amp', '<': 'lt', '>': 'gt', '"': 'quot', "'": 'apos' } as const)[c as '&']};`);
}

/** Text of the first `<tag>` element, decoded, or undefined. */
export function xmlText(xml: string, tag: string): string | undefined {
  const m = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`).exec(xml);
  return m ? decodeXml(m[1]!) : undefined;
}

/** Inner XML of every `<tag>` element. */
export function xmlBlocks(xml: string, tag: string): string[] {
  const out: string[] = [];
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'g');
  for (let m = re.exec(xml); m; m = re.exec(xml)) out.push(m[1]!);
  return out;
}

/** Fields of an S3 / GCS / Azure `<Error>` document. */
export interface ProviderErrorBody {
  code?: string;
  region?: string;
  endpoint?: string;
  bucket?: string;
  /** Azure puts the failing detail in AuthenticationErrorDetail. */
  authDetail?: string;
}

export function parseErrorXml(xml: string): ProviderErrorBody {
  if (!xml || !/<Error[\s>]/.test(xml)) return {};
  const code = xmlText(xml, 'Code');
  return {
    code: code && /^[A-Za-z0-9_.-]{1,64}$/.test(code) ? code : undefined,
    region: sanitizeToken(xmlText(xml, 'Region')),
    endpoint: sanitizeToken(xmlText(xml, 'Endpoint')),
    bucket: sanitizeToken(xmlText(xml, 'BucketName') ?? xmlText(xml, 'Bucket')),
    authDetail: xmlText(xml, 'AuthenticationErrorDetail')?.slice(0, 200),
  };
}

/** Keep only short, boring tokens from upstream (no whitespace, no markup). */
function sanitizeToken(v: string | undefined): string | undefined {
  if (!v) return undefined;
  const t = v.trim();
  return /^[A-Za-z0-9._:-]{1,128}$/.test(t) ? t : undefined;
}
