/**
 * IP parsing and the OWASP SSRF deny ranges. Used to reject IP-literal endpoints and, optionally,
 * hostnames whose DNS answers point at private or reserved space.
 */

/** Strict dotted-quad decimal (what WHATWG URL normalises every IPv4 spelling to). */
export function parseIPv4(s: string): number | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  if (parts.some((p) => p > 255)) return null;
  return ((parts[0]! << 24) >>> 0) + (parts[1]! << 16) + (parts[2]! << 8) + parts[3]!;
}

/** Parses an IPv6 address (no brackets, no zone) into eight 16-bit groups. */
export function parseIPv6(input: string): number[] | null {
  let s = input.toLowerCase();
  if (s.includes('%')) return null;
  if (!/^[0-9a-f:.]+$/.test(s)) return null;
  // Embedded IPv4 tail, e.g. ::ffff:127.0.0.1
  const v4m = /^(.*:)(\d{1,3}(?:\.\d{1,3}){3})$/.exec(s);
  if (v4m) {
    const v4 = parseIPv4(v4m[2]!);
    if (v4 === null) return null;
    s = `${v4m[1]}${((v4 >>> 16) & 0xffff).toString(16)}:${(v4 & 0xffff).toString(16)}`;
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const parse = (part: string) => (part === '' ? [] : part.split(':'));
  const head = parse(halves[0]!);
  const tail = halves.length === 2 ? parse(halves[1]!) : [];
  const groups = [...head, ...tail];
  if (groups.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null;
  if (halves.length === 1 && groups.length !== 8) return null;
  if (halves.length === 2 && groups.length > 7) return null;
  const zeros = new Array(8 - groups.length).fill('0');
  const all = halves.length === 2 ? [...head, ...zeros, ...tail] : groups;
  return all.map((g) => parseInt(g, 16));
}

type V4Range = [base: number, bits: number];

function v4(cidr: string): V4Range {
  const [ip, bits] = cidr.split('/');
  return [parseIPv4(ip!)!, Number(bits)];
}

/** IPv4 deny list: OWASP minimum plus the other IANA special-purpose ranges. */
const V4_DENY: V4Range[] = [
  '0.0.0.0/8', // "this network"
  '10.0.0.0/8', // private
  '100.64.0.0/10', // carrier-grade NAT
  '127.0.0.0/8', // loopback
  '169.254.0.0/16', // link-local, cloud metadata
  '172.16.0.0/12', // private
  '192.0.0.0/24', // IETF protocol assignments
  '192.0.2.0/24', // TEST-NET-1
  '192.88.99.0/24', // 6to4 relay anycast
  '192.168.0.0/16', // private
  '198.18.0.0/15', // benchmarking
  '198.51.100.0/24', // TEST-NET-2
  '203.0.113.0/24', // TEST-NET-3
  '224.0.0.0/4', // multicast
  '240.0.0.0/4', // reserved + broadcast
].map(v4);

export function isReservedIPv4(addr: number): boolean {
  return V4_DENY.some(([base, bits]) => {
    const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
    return ((addr & mask) >>> 0) === ((base & mask) >>> 0);
  });
}

function v6Prefix(groups: number[], prefix: number[], bits: number): boolean {
  for (let i = 0; i < 8 && bits > 0; i++) {
    const take = Math.min(16, bits);
    const mask = take === 16 ? 0xffff : (0xffff << (16 - take)) & 0xffff;
    if ((groups[i]! & mask) !== ((prefix[i] ?? 0) & mask)) return false;
    bits -= take;
  }
  return true;
}

const V6_DENY: [number[], number][] = [
  [[0, 0, 0, 0, 0, 0, 0, 0], 128], // unspecified
  [[0, 0, 0, 0, 0, 0, 0, 1], 128], // loopback
  [[0, 0, 0, 0, 0, 0xffff], 96], // IPv4-mapped
  [[0, 0, 0, 0, 0xffff, 0], 96], // IPv4-translated
  [[0, 0, 0, 0, 0, 0], 96], // IPv4-compatible (deprecated)
  [[0x64, 0xff9b, 0, 0, 0, 0], 96], // NAT64
  [[0x64, 0xff9b, 1], 48], // local NAT64
  [[0x100, 0, 0, 0], 64], // discard
  [[0x2001, 0], 23], // IETF protocol assignments (incl. Teredo 2001::/32)
  [[0x2001, 0xdb8], 32], // documentation
  [[0x2002], 16], // 6to4
  [[0xfc00], 7], // unique local
  [[0xfe80], 10], // link-local
  [[0xfec0], 10], // site-local (deprecated)
  [[0xff00], 8], // multicast
  [[0xfd00, 0xec2, 0, 0, 0, 0, 0, 0x254], 128], // AWS IMDS IPv6 (inside fc00::/7 too)
];

export function isReservedIPv6(groups: number[]): boolean {
  return V6_DENY.some(([prefix, bits]) => v6Prefix(groups, prefix, bits));
}

/** True for any IPv4/IPv6 address in private, loopback, link-local, metadata or other reserved space. */
export function isPrivateOrReservedIp(ip: string): boolean {
  const s = ip.replace(/^\[|\]$/g, '');
  const a4 = parseIPv4(s);
  if (a4 !== null) return isReservedIPv4(a4);
  const a6 = parseIPv6(s);
  if (a6 !== null) return isReservedIPv6(a6);
  return true; // unparseable: fail closed
}

/**
 * True when a raw host string is an IP literal in any spelling a URL parser might accept:
 * dotted decimal, octal (`0177.0.0.1`), hex (`0x7f.1`), a single integer (`2130706433`),
 * short forms (`127.1`) or bracketed IPv6.
 */
export function looksLikeIpLiteral(host: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, '');
  if (h.startsWith('[') || h.includes(':')) return true;
  if (parseIPv4(h) !== null) return true;
  const labels = h.split('.');
  if (labels.length > 4 || labels.length === 0) return false;
  return labels.every((l) => /^(0x[0-9a-f]*|[0-9]+)$/.test(l));
}
