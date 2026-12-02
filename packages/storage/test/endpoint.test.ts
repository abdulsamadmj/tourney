import { describe, expect, it } from 'vitest';
import {
  checkResolvedAddresses,
  isPrivateOrReservedIp,
  looksLikeIpLiteral,
  validateEndpoint,
  validateEndpointWithDns,
  type EndpointPolicy,
  type HintKey,
} from '../src/index.js';

const OWN = { blockedHosts: ['tourney.example.org', 'tourney-app.workers.dev'] } satisfies EndpointPolicy;

describe('validateEndpoint: accepted and normalised', () => {
  const ok: [string, EndpointPolicy, string][] = [
    ['https://s3.eu-west-2.amazonaws.com', {}, 'https://s3.eu-west-2.amazonaws.com'],
    ['  https://S3.EU-WEST-2.AmazonAWS.com/  ', {}, 'https://s3.eu-west-2.amazonaws.com'],
    ['https://s3.us-west-004.backblazeb2.com?x=1#frag', {}, 'https://s3.us-west-004.backblazeb2.com'],
    ['https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com', { provider: 'r2' }, 'https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com'],
    ['https://0123456789abcdef0123456789abcdef.eu.r2.cloudflarestorage.com', { provider: 'r2' }, 'https://0123456789abcdef0123456789abcdef.eu.r2.cloudflarestorage.com'],
    ['https://abcdefghijklmnopqrst.storage.supabase.co/storage/v1/s3', { provider: 'supabase' }, 'https://abcdefghijklmnopqrst.storage.supabase.co/storage/v1/s3'],
    ['https://abcdefghijklmnopqrst.storage.supabase.co/storage/v1/s3/', { provider: 'supabase' }, 'https://abcdefghijklmnopqrst.storage.supabase.co/storage/v1/s3'],
    ['https://minio.example.com:9000', { provider: 'minio' }, 'https://minio.example.com:9000'],
    ['https://minio.example.com:8443', { provider: 'minio' }, 'https://minio.example.com:8443'],
    ['https://minio.example.com:443', { provider: 'minio' }, 'https://minio.example.com'],
    ['https://objects.example.net', { provider: 'generic' }, 'https://objects.example.net'],
    ['https://storage.googleapis.com', { provider: 'gcs' }, 'https://storage.googleapis.com'],
    ['https://media.example.com/tourney/photos', { purpose: 'publicBaseUrl' }, 'https://media.example.com/tourney/photos'],
    ['https://xn--bcher-kva.de', {}, 'https://xn--bcher-kva.de'],
    ['https://bücher.de', {}, 'https://xn--bcher-kva.de'],
    ['https://s3.example.com.', {}, 'https://s3.example.com'],
    ['https://8.8.8.8.example.com', {}, 'https://8.8.8.8.example.com'],
  ];
  for (const [input, policy, expected] of ok) {
    it(`${JSON.stringify(input)} -> ${expected}`, () => {
      const r = validateEndpoint(input, policy);
      if (!r.ok) throw new Error(`rejected with ${r.error.hint}`);
      expect(r.value).toBe(expected);
    });
  }
});

describe('validateEndpoint: SSRF and misconfig cases rejected', () => {
  const bad: [string, HintKey, EndpointPolicy?][] = [
    // scheme
    ['http://s3.amazonaws.com', 'endpoint_not_https'],
    ['ftp://s3.amazonaws.com', 'endpoint_not_https'],
    ['file:///etc/passwd', 'endpoint_not_https'],
    ['gopher://s3.amazonaws.com:70/', 'endpoint_not_https'],
    ['javascript:alert(1)', 'endpoint_invalid'],
    ['s3.amazonaws.com', 'endpoint_not_https'],
    ['//s3.amazonaws.com', 'endpoint_invalid'],
    ['', 'endpoint_invalid'],
    ['   ', 'endpoint_invalid'],
    ['https://', 'endpoint_invalid'],
    ['https://exa mple.com', 'endpoint_invalid'],
    ['https://example.com\\@evil.com', 'endpoint_invalid'],
    ['https://example.com\n.evil.com', 'endpoint_invalid'],
    // userinfo
    ['https://user:pass@s3.amazonaws.com', 'endpoint_has_credentials'],
    ['https://AKIA@s3.amazonaws.com', 'endpoint_has_credentials'],
    ['https://s3.amazonaws.com@169.254.169.254', 'endpoint_has_credentials'],
    ['https://evil.com#@s3.amazonaws.com', 'endpoint_has_credentials'],
    // IPv4 literals in every spelling
    ['https://127.0.0.1', 'endpoint_ip_literal'],
    ['https://8.8.8.8', 'endpoint_ip_literal'],
    ['https://169.254.169.254', 'endpoint_ip_literal'],
    ['https://2130706433', 'endpoint_ip_literal'],
    ['https://0x7f000001', 'endpoint_ip_literal'],
    ['https://0x7f.0x0.0x0.0x1', 'endpoint_ip_literal'],
    ['https://0177.0.0.1', 'endpoint_ip_literal'],
    ['https://017700000001', 'endpoint_ip_literal'],
    ['https://127.1', 'endpoint_ip_literal'],
    ['https://127.0.1', 'endpoint_ip_literal'],
    ['https://0', 'endpoint_ip_literal'],
    ['https://0.0.0.0', 'endpoint_ip_literal'],
    ['https://10.0.0.1:443', 'endpoint_ip_literal'],
    ['https://127.0.0.1.', 'endpoint_ip_literal'],
    ['https://１２７.０.０.１', 'endpoint_ip_literal'],
    ['https://127。0。0。1', 'endpoint_ip_literal'],
    // IPv6 literals, mapped and translated forms
    ['https://[::1]', 'endpoint_ip_literal'],
    ['https://[::]', 'endpoint_ip_literal'],
    ['https://[::ffff:127.0.0.1]', 'endpoint_ip_literal'],
    ['https://[::ffff:7f00:1]', 'endpoint_ip_literal'],
    ['https://[0:0:0:0:0:ffff:169.254.169.254]', 'endpoint_ip_literal'],
    ['https://[fd00:ec2::254]', 'endpoint_ip_literal'],
    ['https://[fe80::1%25en0]', 'endpoint_ip_literal'],
    ['https://[2606:4700:4700::1111]', 'endpoint_ip_literal'],
    ['https://[64:ff9b::7f00:1]:443', 'endpoint_ip_literal'],
    // local / private names
    ['https://localhost', 'endpoint_private_host'],
    ['https://LOCALHOST.', 'endpoint_private_host'],
    ['https://foo.localhost', 'endpoint_private_host'],
    ['https://ⓛocalhost', 'endpoint_private_host'],
    ['https://minio', 'endpoint_private_host'],
    ['https://nas.local', 'endpoint_private_host'],
    ['https://metadata.google.internal', 'endpoint_private_host'],
    ['https://minio.corp', 'endpoint_private_host'],
    ['https://router.home.arpa', 'endpoint_private_host'],
    ['https://1.0.0.127.in-addr.arpa', 'endpoint_private_host'],
    ['https://nas.lan', 'endpoint_private_host'],
    ['https://box.intranet', 'endpoint_private_host'],
    ['https://storage.test', 'endpoint_private_host'],
    ['https://storage.example', 'endpoint_private_host'],
    ['https://x.invalid', 'endpoint_private_host'],
    ['https://abc.onion', 'endpoint_private_host'],
    // wildcard DNS that maps to embedded IPs, and Workers' own domain
    ['https://127.0.0.1.nip.io', 'endpoint_private_host'],
    ['https://10-0-0-1.sslip.io', 'endpoint_private_host'],
    ['https://app.localtest.me', 'endpoint_private_host'],
    ['https://lvh.me', 'endpoint_private_host'],
    ['https://other-app.workers.dev', 'endpoint_private_host'],
    // the app's own hosts
    ['https://tourney.example.org', 'endpoint_own_host', OWN],
    ['https://api.tourney.example.org', 'endpoint_own_host', OWN],
    ['https://TOURNEY.EXAMPLE.ORG.', 'endpoint_own_host', OWN],
    // ports
    ['https://s3.amazonaws.com:8443', 'endpoint_port'],
    ['https://s3.amazonaws.com:22', 'endpoint_port'],
    ['https://s3.amazonaws.com:80', 'endpoint_port'],
    ['https://objects.example.net:9000', 'endpoint_port', { provider: 'generic' }],
    ['https://minio.example.com:6379', 'endpoint_port', { provider: 'minio' }],
    // bucket and path in the endpoint
    ['https://s3.eu-west-2.amazonaws.com/photos', 'endpoint_has_bucket', { bucket: 'photos' }],
    ['https://photos.s3.eu-west-2.amazonaws.com', 'endpoint_has_bucket', { bucket: 'photos' }],
    ['https://s3.eu-west-2.amazonaws.com/some/path', 'endpoint_has_path'],
    ['https://abcdefghijklmnopqrst.storage.supabase.co/storage/v1/s3/photos', 'endpoint_has_bucket', { provider: 'supabase', bucket: 'photos' }],
    ['https://abcdefghijklmnopqrst.storage.supabase.co/rest/v1', 'endpoint_has_path', { provider: 'supabase' }],
    // provider host allowlist
    ['https://evil.example.com', 'endpoint_wrong_provider', { provider: 'r2' }],
    ['https://r2.cloudflarestorage.com.evil.com', 'endpoint_wrong_provider', { provider: 'r2' }],
    ['https://s3.amazonaws.com.evil.net', 'endpoint_wrong_provider', { provider: 'aws' }],
    ['https://storage.googleapis.com.evil.net', 'endpoint_wrong_provider', { provider: 'gcs' }],
    ['https://s3.eu-central-1.wasabisys.com', 'endpoint_wrong_provider', { provider: 'b2' }],
  ];
  for (const [input, hint, policy] of bad) {
    it(`${JSON.stringify(input)} -> ${hint}`, () => {
      const r = validateEndpoint(input, policy ?? {});
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.error.hint).toBe(hint);
        expect(r.error.code).toBe('misconfig');
      }
    });
  }

  it('only accepts http when a test opts in', () => {
    expect(validateEndpoint('http://minio.example.com', { allowInsecureHttp: true }).ok).toBe(true);
  });
});

describe('IP helpers', () => {
  it.each([
    ['127.0.0.1', true],
    ['10.1.2.3', true],
    ['172.16.0.1', true],
    ['172.31.255.255', true],
    ['172.32.0.1', false],
    ['192.168.1.1', true],
    ['169.254.169.254', true],
    ['100.64.0.1', true],
    ['0.0.0.0', true],
    ['224.0.0.1', true],
    ['255.255.255.255', true],
    ['198.18.0.1', true],
    ['8.8.8.8', false],
    ['104.16.0.1', false],
    ['::1', true],
    ['::', true],
    ['::ffff:8.8.8.8', true],
    ['::ffff:127.0.0.1', true],
    ['64:ff9b::808:808', true],
    ['fc00::1', true],
    ['fd12:3456::1', true],
    ['fe80::1', true],
    ['ff02::1', true],
    ['2001:db8::1', true],
    ['2002:7f00:1::', true],
    ['2606:4700:4700::1111', false],
    ['2a00:1450:4001:80b::200e', false],
    ['not-an-ip', true],
  ])('isPrivateOrReservedIp(%s) = %s', (ip, expected) => {
    expect(isPrivateOrReservedIp(ip)).toBe(expected);
  });

  it.each(['0x7f.1', '0177.1', '2130706433', '1.2.3.4', '[::1]', '0x', '00'])('looksLikeIpLiteral(%s)', (h) => {
    expect(looksLikeIpLiteral(h)).toBe(true);
  });
  it.each(['s3.amazonaws.com', '1.2.3.4.example.com', 'a1b2.example'])('not an IP literal: %s', (h) => {
    expect(looksLikeIpLiteral(h)).toBe(false);
  });
});

describe('DNS-over-HTTPS check (injected fetch)', () => {
  const doh = (answers: Record<string, { type: number; data: string }[]>, status = 0) => async (input: Request | string | URL) => {
    const u = new URL(String(input));
    expect(u.origin).toBe('https://cloudflare-dns.com');
    return Response.json({ Status: status, Answer: answers[u.searchParams.get('type')!] ?? [] });
  };

  it('passes public addresses', async () => {
    const r = await checkResolvedAddresses('s3.example.com', { fetch: doh({ A: [{ type: 1, data: '52.95.150.1' }], AAAA: [{ type: 28, data: '2600:1f18::1' }] }) });
    expect(r).toEqual({ ok: true, value: ['52.95.150.1', '2600:1f18::1'] });
  });

  it('ignores CNAME records but checks what they lead to', async () => {
    const r = await checkResolvedAddresses('s3.example.com', {
      fetch: doh({ A: [{ type: 5, data: 'internal.example.' }, { type: 1, data: '10.0.0.5' }] }),
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBe('endpoint_private_address');
  });

  it.each(['127.0.0.1', '169.254.169.254', '192.168.0.10', '0.0.0.0'])('rejects a host resolving to %s', async (ip) => {
    const r = await checkResolvedAddresses('rebind.example.com', { fetch: doh({ A: [{ type: 1, data: '8.8.8.8' }, { type: 1, data: ip }] }) });
    expect(r.ok).toBe(false);
  });

  it.each(['::1', '::ffff:10.0.0.1', 'fd00::1', 'fe80::2'])('rejects a host resolving to AAAA %s', async (ip) => {
    const r = await checkResolvedAddresses('rebind.example.com', { fetch: doh({ A: [{ type: 1, data: '8.8.8.8' }], AAAA: [{ type: 28, data: ip }] }) });
    expect(r.ok).toBe(false);
  });

  it('rejects names that do not resolve, and resolver failures', async () => {
    expect((await checkResolvedAddresses('nx.example.com', { fetch: doh({}, 3) })).ok).toBe(false);
    expect((await checkResolvedAddresses('x.example.com', { fetch: doh({}, 2) })).ok).toBe(false);
    const boom = async () => {
      throw new TypeError('fetch failed');
    };
    const r = await checkResolvedAddresses('x.example.com', { fetch: boom });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBe('endpoint_dns_failed');
  });

  it('validateEndpointWithDns runs the syntactic check first', async () => {
    let called = false;
    const spy = async () => {
      called = true;
      return Response.json({ Status: 0, Answer: [] });
    };
    const r = await validateEndpointWithDns('https://127.0.0.1', {}, { fetch: spy });
    expect(r.ok).toBe(false);
    expect(called).toBe(false);
    const ok = await validateEndpointWithDns('https://s3.example.com/', {}, { fetch: doh({ A: [{ type: 1, data: '52.95.150.1' }] }) });
    expect(ok).toEqual({ ok: true, value: 'https://s3.example.com' });
  });
});
