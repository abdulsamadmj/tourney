/**
 * Minimal, dependency-free QR Code encoder (ISO/IEC 18004 Model 2).
 *
 * - Byte mode only (text is UTF-8 encoded), versions 1–40, ECC levels L/M/Q/H.
 * - Picks the smallest version that fits the text at the requested ECC level.
 * - Reed–Solomon error correction over GF(256) (poly 0x11D), split into blocks and
 *   interleaved per the spec's tables.
 * - Draws finder, separator, timing and alignment patterns, the dark module, BCH-coded
 *   format info and (version >= 7) version info, then tries all 8 data masks and keeps
 *   the one with the lowest standard penalty score.
 *
 * Pure TS: no DOM, no imports. Render with `qrToSvgPath`.
 * Structure follows Project Nayuki's reference QR generator (MIT).
 */

export type QrEcc = 'L' | 'M' | 'Q' | 'H';

const ECC_INDEX: Record<QrEcc, number> = { L: 0, M: 1, Q: 2, H: 3 };
/** 2-bit ECC indicator used in the format info (note: not in L,M,Q,H order). */
const ECC_FORMAT_BITS: Record<QrEcc, number> = { L: 1, M: 0, Q: 3, H: 2 };

/** ECC codewords per block, indexed [ecc][version] (index 0 unused). */
const ECC_PER_BLOCK: readonly (readonly number[])[] = [
  [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
  [-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  [-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
];

/** Number of error-correction blocks, indexed [ecc][version]. */
const NUM_BLOCKS: readonly (readonly number[])[] = [
  [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
  [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
  [-1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
  [-1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81],
];

/* ---------------------------------------------------------------- capacity */

/** Data + ECC modules available in a version (everything that isn't a function pattern). */
function rawDataModules(ver: number): number {
  let n = (16 * ver + 128) * ver + 64;
  if (ver >= 2) {
    const align = Math.floor(ver / 7) + 2;
    n -= (25 * align - 10) * align - 55;
    if (ver >= 7) n -= 36;
  }
  return n;
}

/** Data codewords (bytes) available after ECC for a version/ECC level. */
function dataCodewords(ver: number, ecc: QrEcc): number {
  const e = ECC_INDEX[ecc];
  return Math.floor(rawDataModules(ver) / 8) - ECC_PER_BLOCK[e]![ver]! * NUM_BLOCKS[e]![ver]!;
}

/** Centre coordinates of alignment patterns (shared by rows and columns). */
function alignmentPositions(ver: number): number[] {
  if (ver === 1) return [];
  const count = Math.floor(ver / 7) + 2;
  const step = Math.floor((ver * 8 + count * 3 + 5) / (count * 4 - 4)) * 2;
  const out = [6];
  for (let pos = ver * 4 + 17 - 7; out.length < count; pos -= step) out.splice(1, 0, pos);
  return out;
}

/* ------------------------------------------------------------ Reed–Solomon */

/** Multiply in GF(2^8) modulo x^8 + x^4 + x^3 + x^2 + 1 (0x11D). */
function gfMul(x: number, y: number): number {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}

/** Generator polynomial (x - a^0)(x - a^1)...(x - a^(degree-1)), leading 1 dropped. */
function rsGenerator(degree: number): number[] {
  const g = new Array<number>(degree).fill(0);
  g[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      g[j] = gfMul(g[j]!, root);
      if (j + 1 < degree) g[j] ^= g[j + 1]!;
    }
    root = gfMul(root, 0x02);
  }
  return g;
}

/** ECC bytes = remainder of data(x) * x^degree divided by the generator. */
function rsRemainder(data: readonly number[], gen: readonly number[]): number[] {
  const rem = new Array<number>(gen.length).fill(0);
  for (const b of data) {
    const factor = b ^ rem.shift()!;
    rem.push(0);
    for (let i = 0; i < gen.length; i++) rem[i] ^= gfMul(gen[i]!, factor);
  }
  return rem;
}

/** Reed–Solomon ECC bytes for `data` with `degree` check bytes (exported for tests). */
export function reedSolomonEcc(data: readonly number[], degree: number): number[] {
  return rsRemainder(data, rsGenerator(degree));
}

/** Split data into blocks, append ECC to each and interleave per the spec. */
function addEccAndInterleave(data: readonly number[], ver: number, ecc: QrEcc): number[] {
  const e = ECC_INDEX[ecc];
  const numBlocks = NUM_BLOCKS[e]![ver]!;
  const eccLen = ECC_PER_BLOCK[e]![ver]!;
  const raw = Math.floor(rawDataModules(ver) / 8);
  const numShort = numBlocks - (raw % numBlocks); // short blocks come first, long ones have +1 data byte
  const shortLen = Math.floor(raw / numBlocks);
  const gen = rsGenerator(eccLen);

  const blocks: number[][] = [];
  for (let i = 0, k = 0; i < numBlocks; i++) {
    const dat = data.slice(k, k + shortLen - eccLen + (i < numShort ? 0 : 1));
    k += dat.length;
    const block = dat.concat(rsRemainder(dat, gen));
    if (i < numShort) block.splice(dat.length, 0, 0); // placeholder so all blocks align
    blocks.push(block);
  }

  const out: number[] = [];
  for (let i = 0; i < blocks[0]!.length; i++) {
    for (let j = 0; j < blocks.length; j++) {
      // Skip the placeholder byte in short blocks.
      if (i !== shortLen - eccLen || j >= numShort) out.push(blocks[j]![i]!);
    }
  }
  return out;
}

/* --------------------------------------------------------------- encoding */

function utf8(text: string): number[] {
  const out: number[] = [];
  for (const ch of text) {
    let c = ch.codePointAt(0)!;
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return out;
}

/** Byte-mode bit stream, terminated and padded to exactly `capacity` codewords. */
function buildDataCodewords(bytes: readonly number[], ver: number, capacity: number): number[] {
  const bits: number[] = [];
  const put = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };
  put(0b0100, 4); // byte mode
  put(bytes.length, ver <= 9 ? 8 : 16);
  for (const b of bytes) put(b, 8);
  const capBits = capacity * 8;
  put(0, Math.min(4, capBits - bits.length)); // terminator
  put(0, (8 - (bits.length % 8)) % 8); // byte align
  for (let pad = 0xec; bits.length < capBits; pad ^= 0xec ^ 0x11) put(pad, 8);

  const out: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j]!;
    out.push(b);
  }
  return out;
}

/* ----------------------------------------------------------------- matrix */

/** 15-bit format info: 2 ECC bits + 3 mask bits, BCH(15,5) with generator 0x537, XOR 0x5412. */
export function formatBits(ecc: QrEcc, mask: number): number {
  const data = (ECC_FORMAT_BITS[ecc] << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data << 10) | rem) ^ 0x5412;
}

/** 18-bit version info: 6 version bits, BCH(18,6) with generator 0x1F25. */
export function versionBits(ver: number): number {
  let rem = ver;
  for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
  return (ver << 12) | rem;
}

const MASKS: readonly ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

class Grid {
  readonly ver: number;
  readonly size: number;
  readonly mod: boolean[][];
  readonly fn: boolean[][]; // true = function pattern (not data, not masked)

  constructor(ver: number) {
    this.ver = ver;
    this.size = ver * 4 + 17;
    this.mod = Array.from({ length: this.size }, () => new Array<boolean>(this.size).fill(false));
    this.fn = Array.from({ length: this.size }, () => new Array<boolean>(this.size).fill(false));
  }

  /** Set a function module at column x, row y. */
  set(x: number, y: number, dark: boolean): void {
    this.mod[y]![x] = dark;
    this.fn[y]![x] = true;
  }

  drawFunctionPatterns(): void {
    const s = this.size;
    // Timing patterns (row 6 and column 6).
    for (let i = 0; i < s; i++) {
      this.set(6, i, i % 2 === 0);
      this.set(i, 6, i % 2 === 0);
    }
    // Finder patterns + their light separators (the 9x9 area clipped to the grid).
    for (const [cx, cy] of [[3, 3], [s - 4, 3], [3, s - 4]] as const) {
      for (let dy = -4; dy <= 4; dy++) {
        for (let dx = -4; dx <= 4; dx++) {
          const x = cx + dx;
          const y = cy + dy;
          const d = Math.max(Math.abs(dx), Math.abs(dy));
          if (x >= 0 && x < s && y >= 0 && y < s) this.set(x, y, d !== 2 && d !== 4);
        }
      }
    }
    // Alignment patterns, skipping the three that would overlap finders.
    const pos = alignmentPositions(this.ver);
    const last = pos.length - 1;
    for (let i = 0; i <= last; i++) {
      for (let j = 0; j <= last; j++) {
        if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) continue;
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            this.set(pos[i]! + dx, pos[j]! + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
          }
        }
      }
    }
    this.drawFormat('M', 0); // reserve the format areas (real bits written later)
    // Version info: two 6x3 blocks near the top-right and bottom-left finders.
    if (this.ver >= 7) {
      const bits = versionBits(this.ver);
      for (let i = 0; i < 18; i++) {
        const dark = ((bits >>> i) & 1) === 1;
        const a = s - 11 + (i % 3);
        const b = Math.floor(i / 3);
        this.set(a, b, dark);
        this.set(b, a, dark);
      }
    }
  }

  /** Write both copies of the format info, plus the always-dark module. */
  drawFormat(ecc: QrEcc, mask: number): void {
    const bits = formatBits(ecc, mask);
    const bit = (i: number) => ((bits >>> i) & 1) === 1;
    const s = this.size;
    // Copy 1: around the top-left finder.
    for (let i = 0; i <= 5; i++) this.set(8, i, bit(i));
    this.set(8, 7, bit(6));
    this.set(8, 8, bit(7));
    this.set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) this.set(14 - i, 8, bit(i));
    // Copy 2: split between the top-right and bottom-left finders.
    for (let i = 0; i < 8; i++) this.set(s - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) this.set(8, s - 15 + i, bit(i));
    this.set(8, s - 8, true); // dark module
  }

  /** Place codeword bits in the two-column zigzag, bottom-right upward, skipping column 6. */
  drawCodewords(data: readonly number[]): void {
    const s = this.size;
    let i = 0;
    for (let right = s - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      const upward = ((right + 1) & 2) === 0;
      for (let v = 0; v < s; v++) {
        const y = upward ? s - 1 - v : v;
        for (let j = 0; j < 2; j++) {
          const x = right - j;
          if (this.fn[y]![x] || i >= data.length * 8) continue;
          this.mod[y]![x] = ((data[i >>> 3]! >>> (7 - (i & 7))) & 1) === 1;
          i++;
        }
      }
    }
  }

  /** XOR a mask over data modules (applying twice undoes it). */
  applyMask(mask: number): void {
    const m = MASKS[mask]!;
    for (let y = 0; y < this.size; y++) {
      for (let x = 0; x < this.size; x++) {
        if (!this.fn[y]![x] && m(x, y)) this.mod[y]![x] = !this.mod[y]![x];
      }
    }
  }

  /** Standard penalty score (rules N1–N4); lower is better. */
  penalty(): number {
    const s = this.size;
    const m = this.mod;
    const at = (x: number, y: number, horiz: boolean) => (horiz ? m[y]![x]! : m[x]![y]!);
    let score = 0;

    for (const horiz of [true, false]) {
      for (let a = 0; a < s; a++) {
        // N1: runs of >= 5 same-coloured modules: 3 + (run - 5).
        let run = 1;
        for (let b = 1; b <= s; b++) {
          if (b < s && at(b, a, horiz) === at(b - 1, a, horiz)) run++;
          else {
            if (run >= 5) score += 3 + run - 5;
            run = 1;
          }
        }
        // N3: finder-like 1:1:3:1:1 pattern with 4 light modules on either side: 40 each.
        for (let b = 0; b + 11 <= s; b++) {
          let p1 = true; // 1011101 0000
          let p2 = true; // 0000 1011101
          for (let k = 0; k < 11; k++) {
            const v = at(b + k, a, horiz);
            if (v !== (FINDER_A[k] === 1)) p1 = false;
            if (v !== (FINDER_B[k] === 1)) p2 = false;
          }
          if (p1) score += 40;
          if (p2) score += 40;
        }
      }
    }

    // N2: each 2x2 block of one colour: 3.
    for (let y = 0; y < s - 1; y++) {
      for (let x = 0; x < s - 1; x++) {
        const c = m[y]![x];
        if (c === m[y]![x + 1] && c === m[y + 1]![x] && c === m[y + 1]![x + 1]) score += 3;
      }
    }

    // N4: 10 per full 5% the dark ratio deviates from 50%.
    let dark = 0;
    for (const row of m) for (const v of row) if (v) dark++;
    const total = s * s;
    score += Math.floor(Math.abs(dark * 20 - total * 10) / total) * 10;
    return score;
  }
}

const FINDER_A = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0] as const;
const FINDER_B = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1] as const;

/* ------------------------------------------------------------------- API */

/**
 * Encode `text` (UTF-8, byte mode) as a QR code. Returns the module matrix,
 * `matrix[row][col]`, true = dark, without a quiet zone. Size is 17 + 4 * version.
 * Throws if the text doesn't fit in version 40 at the given ECC level.
 */
export function encodeQr(text: string, ecc: QrEcc = 'M'): boolean[][] {
  const bytes = utf8(text);
  let ver = 1;
  for (; ver <= 40; ver++) {
    const needBits = 4 + (ver <= 9 ? 8 : 16) + bytes.length * 8;
    if (needBits <= dataCodewords(ver, ecc) * 8) break;
  }
  if (ver > 40) {
    throw new Error(`QR: ${bytes.length} bytes is too long for a QR code at ECC level ${ecc} (max version 40).`);
  }

  const grid = new Grid(ver);
  grid.drawFunctionPatterns();
  grid.drawCodewords(addEccAndInterleave(buildDataCodewords(bytes, ver, dataCodewords(ver, ecc)), ver, ecc));

  // Try every mask and keep the lowest-penalty one.
  let best = 0;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    grid.applyMask(mask);
    grid.drawFormat(ecc, mask);
    const score = grid.penalty();
    if (score < bestScore) {
      best = mask;
      bestScore = score;
    }
    grid.applyMask(mask); // undo
  }
  grid.applyMask(best);
  grid.drawFormat(ecc, best);
  return grid.mod;
}

/** Version (1–40) of an encoded matrix, from its size. */
export function qrVersion(matrix: readonly (readonly boolean[])[]): number {
  return (matrix.length - 17) / 4;
}

/**
 * SVG path for the dark modules, one rectangle per horizontal run, offset by a
 * `border`-module quiet zone. Render with `<svg viewBox="0 0 size size"><path d={d}/></svg>`.
 */
export function qrToSvgPath(matrix: readonly (readonly boolean[])[], border = 4): { size: number; d: string } {
  const parts: string[] = [];
  matrix.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (!row[x]) continue;
      const start = x;
      while (x + 1 < row.length && row[x + 1]) x++;
      const len = x - start + 1;
      parts.push(`M${start + border} ${y + border}h${len}v1h-${len}z`);
    }
  });
  return { size: matrix.length + border * 2, d: parts.join('') };
}
