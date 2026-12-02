/**
 * SSRF, second layer: resolves a tenant bucket's endpoint (and public link address) over
 * DNS-over-HTTPS before the Worker connects to it, and refuses any host that resolves into private
 * or reserved space (@tourney/storage checkResolvedAddresses). validateEndpoint already refused IP
 * literals and local names; this catches public-looking names that point inside.
 *
 * Called by PUT /storage (save) and POST /storage/verify (worker/routes/storage.ts).
 *   - private / reserved answer: 400 `invalid_storage_settings` (hint endpoint_private_address).
 *   - DoH lookup failed (resolver down, timeout, no answer): soft. The host is reported as
 *     unchecked and the request carries on; the connection test then fails on its own if the name
 *     really does not resolve.
 * Workers cannot pin a connection to the checked address, so DNS rebinding stays a residual risk
 * (accepted in the storage report).
 *
 * Test mode (the storage loopback: localhost requests with STORAGE_TEST_LOOPBACK=on): loopback
 * hosts (`*.loop<port>.storage-fake.dev`) are not looked up, they go to 127.0.0.1 on purpose; every
 * other host is looked up at STORAGE_TEST_DOH_URL (a fake resolver), or not at all, so tests never
 * reach the real resolver. Outside test mode the resolver is always Cloudflare's.
 */
import { HttpError } from '../http';
import { isLoopbackHost, loopbackEnabled } from './loopback';
import { checkResolvedAddresses, type FetchLike } from './pkg';

export const DOH_URL = 'https://cloudflare-dns.com/dns-query';
const DOH_TIMEOUT_MS = 3000;

/** Workers must not store the global fetch unbound. */
const boundFetch: FetchLike = (input, init) => fetch(input as RequestInfo, init);

export interface DnsCheckResult {
  /** Hosts whose lookup failed (soft warning). */
  unchecked: string[];
}

/**
 * Checks the hosts of `targets` ({ field: url }); throws 400 on a private or reserved answer.
 * `fetchImpl` is injected by tests (a mocked DoH resolver).
 */
export async function checkEndpointDns(
  c: { env: Env; url: URL },
  targets: Record<string, string | null | undefined>,
  fetchImpl: FetchLike = boundFetch,
): Promise<DnsCheckResult> {
  const loop = loopbackEnabled(c);
  const doh = loop ? c.env.STORAGE_TEST_DOH_URL?.trim() || null : DOH_URL;
  const seen = new Map<string, string>(); // host -> first field naming it
  for (const [field, raw] of Object.entries(targets)) {
    if (!raw) continue;
    let host: string;
    try {
      host = new URL(raw).hostname.toLowerCase();
    } catch {
      continue; // validateEndpoint already refused it
    }
    if (loop && (isLoopbackHost(host) || !doh)) continue;
    if (!seen.has(host)) seen.set(host, field);
  }
  const unchecked: string[] = [];
  const results = await Promise.all(
    [...seen].map(async ([host, field]) => ({ host, field, r: await checkResolvedAddresses(host, { fetch: fetchImpl, dohUrl: doh ?? DOH_URL, timeoutMs: DOH_TIMEOUT_MS }) })),
  );
  for (const { host, field, r } of results) {
    if (r.ok) continue;
    if (r.error.hint === 'endpoint_private_address') {
      throw new HttpError(400, r.error.hintText, 'invalid_storage_settings', { field, hint: r.error.hint });
    }
    unchecked.push(host);
  }
  if (unchecked.length) console.log(JSON.stringify({ event: 'storage_dns_unchecked', hosts: unchecked }));
  return { unchecked };
}
