/**
 * Unbiased random choice, shared by the browser (demo store) and the Worker (AuctionRoom).
 *
 * `Math.floor(Math.random() * n)` is a non-cryptographic PRNG, and `randomUint32 % n` favours the
 * low values whenever 2^32 is not a multiple of n. Here the entropy comes from the platform CSPRNG
 * (`crypto.getRandomValues`, Web Crypto in both browsers and Workers), and rejection sampling
 * throws away the top partial block of 2^32, so every index in [0, n) has exactly the same chance.
 */

const RANGE = 0x1_0000_0000; // 2^32

/** Uniform integer in [0, n), 1 <= n <= 2^32. */
export function fairIndex(n: number, rand: (buf: Uint32Array<ArrayBuffer>) => void = b => void crypto.getRandomValues(b)): number {
  if (!Number.isInteger(n) || n < 1 || n > RANGE) throw new RangeError(`fairIndex: n must be an integer in [1, 2^32], got ${n}`);
  // Largest multiple of n that fits in 2^32; values at or above it would over-weight the low indices.
  const limit = RANGE - (RANGE % n);
  const buf = new Uint32Array(new ArrayBuffer(4));
  // Each draw is accepted with probability limit / 2^32 > 1/2, so this ends after ~1-2 draws.
  for (;;) {
    rand(buf);
    if (buf[0] < limit) return buf[0] % n;
  }
}

/** One item chosen uniformly at random (undefined for an empty list). */
export function fairPick<T>(items: readonly T[]): T | undefined {
  return items.length ? items[fairIndex(items.length)] : undefined;
}
