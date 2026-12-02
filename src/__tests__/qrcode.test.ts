import { describe, it, expect } from 'vitest';
import { encodeQr, formatBits, qrToSvgPath, qrVersion, reedSolomonEcc, versionBits, type QrEcc } from '../lib/qr/qrcode';

const INVITE = `https://tourney.example.workers.dev/invite#${'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_AbCdE'}`;

/** Read the 15 format bits from both copies (see drawFormat for the layout). */
function readFormat(m: boolean[][]): [number, number] {
  const s = m.length;
  const b = (v: boolean | undefined) => (v ? 1 : 0);
  let a = 0;
  let c = 0;
  for (let i = 0; i < 15; i++) {
    const p1 = i <= 5 ? m[i]![8] : i === 6 ? m[7]![8] : i === 7 ? m[8]![8] : i === 8 ? m[8]![7] : m[8]![14 - i];
    const p2 = i < 8 ? m[8]![s - 1 - i] : m[s - 15 + i]![8];
    a |= b(p1) << i;
    c |= b(p2) << i;
  }
  return [a, c];
}

function hasFinder(m: boolean[][], top: number, left: number): boolean {
  for (let dy = 0; dy < 7; dy++) {
    for (let dx = 0; dx < 7; dx++) {
      const ring = Math.max(Math.abs(dx - 3), Math.abs(dy - 3));
      if (m[top + dy]![left + dx] !== (ring !== 2)) return false;
    }
  }
  return true;
}

describe('encodeQr', () => {
  it('sizes the matrix as 17 + 4 * version, picking the smallest version', () => {
    expect(encodeQr('HELLO', 'M')).toHaveLength(21); // v1
    expect(encodeQr('a'.repeat(14), 'M')).toHaveLength(21); // v1-M holds 14 bytes
    expect(encodeQr('a'.repeat(15), 'M')).toHaveLength(25); // ...15 needs v2
    expect(INVITE).toHaveLength(86);
    const versions = (['L', 'M', 'Q', 'H'] as const).map((e) => qrVersion(encodeQr(INVITE, e)));
    expect(versions).toEqual([5, 6, 7, 9]);
    for (const row of encodeQr(INVITE)) expect(row).toHaveLength(41);
  });

  it('supports up to version 40 and throws past its capacity', () => {
    expect(encodeQr('x'.repeat(2953), 'L')).toHaveLength(177);
    expect(() => encodeQr('x'.repeat(2954), 'L')).toThrow(/too long/);
    expect(() => encodeQr('x'.repeat(1274), 'H')).toThrow(/too long/);
  });

  it('counts UTF-8 bytes, not UTF-16 units', () => {
    expect(encodeQr('é'.repeat(7), 'M')).toHaveLength(21); // 14 bytes
    expect(encodeQr('é'.repeat(8), 'M')).toHaveLength(25); // 16 bytes
  });

  it('draws finder patterns in three corners with light separators', () => {
    for (const text of ['HELLO', INVITE]) {
      const m = encodeQr(text);
      const s = m.length;
      expect(hasFinder(m, 0, 0)).toBe(true);
      expect(hasFinder(m, 0, s - 7)).toBe(true);
      expect(hasFinder(m, s - 7, 0)).toBe(true);
      for (let i = 0; i < 8; i++) {
        expect(m[7]![i]).toBe(false);
        expect(m[i]![7]).toBe(false);
        expect(m[7]![s - 1 - i]).toBe(false);
        expect(m[s - 8]![i]).toBe(false);
      }
      expect(m[s - 8]![8]).toBe(true); // dark module
    }
  });

  it('draws alternating timing patterns on row 6 and column 6', () => {
    const m = encodeQr(INVITE);
    for (let i = 8; i < m.length - 8; i++) {
      expect(m[6]![i]).toBe(i % 2 === 0);
      expect(m[i]![6]).toBe(i % 2 === 0);
    }
  });

  it('writes matching, valid format info for the ECC level', () => {
    for (const ecc of ['L', 'M', 'Q', 'H'] as QrEcc[]) {
      const [a, b] = readFormat(encodeQr(INVITE, ecc));
      expect(a).toBe(b);
      const valid = Array.from({ length: 8 }, (_, mask) => formatBits(ecc, mask));
      expect(valid).toContain(a);
    }
  });

  it('writes version info for version >= 7', () => {
    const m = encodeQr(INVITE, 'Q'); // v7
    const s = m.length;
    let bits = 0;
    for (let i = 0; i < 18; i++) if (m[Math.floor(i / 3)]![s - 11 + (i % 3)]) bits |= 1 << i;
    expect(bits).toBe(0x07c94);
  });
});

describe('golden values (ISO/IEC 18004 tables)', () => {
  it('format info BCH codes', () => {
    expect(formatBits('L', 0)).toBe(0b111011111000100);
    expect(formatBits('M', 0)).toBe(0b101010000010010);
    expect(formatBits('Q', 0)).toBe(0b011010101011111);
    expect(formatBits('H', 0)).toBe(0b001011010001001);
    expect(formatBits('M', 5)).toBe(0b100000011001110);
  });

  it('version info BCH codes', () => {
    expect(versionBits(7)).toBe(0b000111110010010100);
    expect(versionBits(40)).toBe(0b101000110001101001);
  });

  it('Reed–Solomon ECC for the spec\'s "HELLO WORLD" 1-M example', () => {
    const data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17];
    expect(reedSolomonEcc(data, 10)).toEqual([196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
  });
});

describe('qrToSvgPath', () => {
  it('adds the quiet zone and merges horizontal runs', () => {
    const { size, d } = qrToSvgPath([
      [true, true, false],
      [false, false, false],
      [false, true, false],
    ]);
    expect(size).toBe(11);
    expect(d).toBe('M4 4h2v1h-2zM5 6h1v1h-1z');
    expect(qrToSvgPath(encodeQr('HELLO'), 2).size).toBe(25);
  });
});
