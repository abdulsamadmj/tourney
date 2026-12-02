/**
 * SSRF guard for tenant-supplied endpoints and public base URLs.
 *
 * Workers already refuse IP-literal fetches and egress outside any private network, but four gaps
 * remain (see the report): hostnames resolving to private space, arbitrary ports on non-proxied
 * hosts, loops through the app's own zone, and redirects. This validator closes what it can at save
 * time; drivers add `redirect: 'manual'` and timeouts on every call.
 */
import { StorageError } from './errors.js';
import type { HintKey } from './hints.js';
import { isPrivateOrReservedIp, looksLikeIpLiteral } from './ip.js';
import { PROVIDER_FACTS } from './provider-facts.js';
import type { FetchLike, ProviderId, Result } from './types.js';

export interface EndpointPolicy {
  /** Ports allowed besides the default 443. Provider presets add 8443/9000 for MinIO. */
  allowedPorts?: number[];
  /** The app's own hosts (e.g. `tourney.example.com`). Blocks the host and all subdomains. */
  blockedHosts?: string[];
  /** Base paths allowed after the host, e.g. `['/storage/v1/s3']`. Default: none. */
  allowedPaths?: string[];
  /** Bucket name, to catch it pasted into the endpoint. */
  bucket?: string;
  /** Applies the provider's hostname allowlist, ports and paths. */
  provider?: ProviderId;
  /** Validating a public base URL (CDN / custom domain): any path is allowed, no host allowlist. */
  purpose?: 'endpoint' | 'publicBaseUrl';
  /** TESTS ONLY. */
  allowInsecureHttp?: boolean;
}

/** Suffixes that never belong to a public storage endpoint. */
const BLOCKED_SUFFIXES = [
  'localhost',
  'local',
  'localdomain',
  'internal',
  'intranet',
  'corp',
  'home',
  'lan',
  'private',
  'home.arpa',
  'arpa',
  'test',
  'example',
  'invalid',
  'onion',
];

/** Public wildcard-DNS services that map names to arbitrary IPs, plus Workers' own domain. */
const BLOCKED_DOMAINS = ['workers.dev', 'nip.io', 'sslip.io', 'xip.io', 'localtest.me', 'lvh.me', 'vcap.me', 'local.gd'];

function err(hint: HintKey, params?: Record<string, string>): { ok: false; error: StorageError } {
  return { ok: false, error: new StorageError({ code: 'misconfig', hint, hintParams: params, op: 'validate-endpoint' }) };
}

function hostMatches(host: string, domain: string): boolean {
  const d = domain.toLowerCase().replace(/^\.+|\.+$/g, '');
  return host === d || host.endsWith(`.${d}`);
}

/**
 * Validates and normalises an endpoint. Returns the origin (plus an allowed base path) on success,
 * e.g. `https://s3.eu-west-2.amazonaws.com` or `https://<ref>.storage.supabase.co/storage/v1/s3`.
 */
export function validateEndpoint(raw: string, policy: EndpointPolicy = {}): Result<string, StorageError> {
  if (typeof raw !== 'string') return err('endpoint_invalid');
  const input = raw.trim();
  if (!input || input.length > 2048) return err('endpoint_invalid');
  // Reject control characters and whitespace inside: parsers disagree on them.
  // eslint-disable-next-line no-control-regex
  if (/[\s\u0000-\u001f\u007f\\]/.test(input)) return err('endpoint_invalid');
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(input)) {
    return /^[a-z0-9.-]+(:\d+)?(\/|$)/i.test(input) ? err('endpoint_not_https') : err('endpoint_invalid');
  }

  // Look at the raw authority too: other parsers (and humans) may read it differently from WHATWG.
  const authority = input.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').split(/[/?#]/)[0] ?? '';
  // An '@' anywhere (even after '#' or '?') is where parsers disagree about the host.
  if (input.includes('@')) return err('endpoint_has_credentials');
  const rawHost = authority.startsWith('[') ? authority.slice(0, authority.indexOf(']') + 1) : authority.split(':')[0]!;
  if (looksLikeIpLiteral(rawHost)) return err('endpoint_ip_literal');

  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return err('endpoint_invalid');
  }

  if (url.protocol !== 'https:' && !(policy.allowInsecureHttp && url.protocol === 'http:')) {
    return err('endpoint_not_https');
  }
  if (url.username || url.password) return err('endpoint_has_credentials');

  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (!host || looksLikeIpLiteral(host) || host.startsWith('[')) return err('endpoint_ip_literal');
  if (!host.includes('.')) return err('endpoint_private_host');
  if (!/^[a-z0-9.-]+$/.test(host) || host.split('.').some((l) => !l || l.length > 63 || l.startsWith('-') || l.endsWith('-'))) {
    return err('endpoint_invalid');
  }
  if (BLOCKED_SUFFIXES.some((s) => hostMatches(host, s))) return err('endpoint_private_host');
  if (BLOCKED_DOMAINS.some((d) => hostMatches(host, d))) return err('endpoint_private_host');
  if ((policy.blockedHosts ?? []).some((d) => hostMatches(host, d))) return err('endpoint_own_host');

  const facts = policy.provider ? PROVIDER_FACTS[policy.provider] : undefined;
  const ports = new Set([443, ...(policy.allowedPorts ?? []), ...(facts?.extraPorts ?? [])]);
  if (policy.allowInsecureHttp) ports.add(80);
  const port = url.port ? Number(url.port) : url.protocol === 'https:' ? 443 : 80;
  if (!ports.has(port)) return err('endpoint_port');

  const bucket = policy.bucket?.toLowerCase();
  const isEndpoint = (policy.purpose ?? 'endpoint') === 'endpoint';
  if (isEndpoint && bucket && host.startsWith(`${bucket}.`)) return err('endpoint_has_bucket');

  let path = url.pathname.replace(/\/+$/, '');
  if (isEndpoint && path) {
    const firstSeg = decodeURIComponent(path.split('/')[1] ?? '').toLowerCase();
    const allowed = [...(policy.allowedPaths ?? []), ...(facts?.allowedPaths ?? [])];
    if (!allowed.includes(path)) {
      if (bucket && firstSeg === bucket) return err('endpoint_has_bucket');
      const stripped = allowed.find((a) => path.startsWith(`${a}/`));
      if (stripped && bucket && path === `${stripped}/${bucket}`) return err('endpoint_has_bucket');
      return err('endpoint_has_path');
    }
  }
  if (!isEndpoint && /%2f|%5c|%2e%2e/i.test(path)) return err('endpoint_invalid');

  if (isEndpoint && facts?.hostPattern && !facts.hostPattern.test(host)) return err('endpoint_wrong_provider');

  const origin = `${url.protocol}//${host}${url.port ? `:${url.port}` : ''}`;
  return { ok: true, value: isEndpoint ? `${origin}${path}` : `${origin}${path}` };
}

export interface DnsCheckOptions {
  /** Fetch used for DNS-over-HTTPS (inject for tests). */
  fetch?: FetchLike;
  /** JSON DoH resolver. Default Cloudflare. */
  dohUrl?: string;
  timeoutMs?: number;
}

interface DohAnswer {
  type: number;
  data: string;
}

/**
 * Resolves the host over DNS-over-HTTPS (A and AAAA) and fails if any address is private or
 * reserved, or nothing resolves. Workers cannot pin the connection to the checked IP, so DNS
 * rebinding stays a residual risk (accepted in the report).
 */
export async function checkResolvedAddresses(host: string, o: DnsCheckOptions = {}): Promise<Result<string[], StorageError>> {
  const f = o.fetch ?? ((i, init) => fetch(i, init));
  const doh = o.dohUrl ?? 'https://cloudflare-dns.com/dns-query';
  const addresses: string[] = [];
  for (const type of ['A', 'AAAA'] as const) {
    let res: Response;
    try {
      const u = new URL(doh);
      u.searchParams.set('name', host);
      u.searchParams.set('type', type);
      res = await f(u.toString(), {
        headers: { accept: 'application/dns-json' },
        redirect: 'manual',
        signal: AbortSignal.timeout(o.timeoutMs ?? 5000),
      });
    } catch {
      return err('endpoint_dns_failed');
    }
    if (!res.ok) return err('endpoint_dns_failed');
    let body: { Status?: number; Answer?: DohAnswer[] };
    try {
      body = (await res.json()) as typeof body;
    } catch {
      return err('endpoint_dns_failed');
    }
    if (body.Status !== undefined && body.Status !== 0 && body.Status !== 3) return err('endpoint_dns_failed');
    for (const a of body.Answer ?? []) {
      if ((type === 'A' && a.type === 1) || (type === 'AAAA' && a.type === 28)) addresses.push(String(a.data));
    }
  }
  if (addresses.length === 0) return err('endpoint_dns_failed');
  if (addresses.some((a) => isPrivateOrReservedIp(a))) return err('endpoint_private_address');
  return { ok: true, value: addresses };
}

/** `validateEndpoint` followed by the optional DoH check. */
export async function validateEndpointWithDns(
  raw: string,
  policy: EndpointPolicy = {},
  dns: DnsCheckOptions = {},
): Promise<Result<string, StorageError>> {
  const v = validateEndpoint(raw, policy);
  if (!v.ok) return v;
  const host = new URL(v.value).hostname;
  const r = await checkResolvedAddresses(host, dns);
  return r.ok ? v : r;
}
