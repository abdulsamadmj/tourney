import { describe, expect, it } from 'vitest';
import { formatRupees, maskUtr, parseAmount, parseName, parseOrganiserEdit, parseUtr, publicName, upiPayLink } from '@/lib/funding/parse';

describe('parseUtr', () => {
  it('finds a 12-digit UTR', () => {
    expect(parseUtr('Paid! UTR 412345678901')).toBe('412345678901');
    expect(parseUtr('412345678901')).toBe('412345678901');
  });
  it('ignores longer and shorter numbers', () => {
    expect(parseUtr('account 1234567890123456, phone 9876543210')).toBeNull();
  });
  it('prefers the labelled one', () => {
    expect(parseUtr('ref no 111111111111 / UPI transaction ID: 222222222222')).toBe('222222222222');
    expect(parseUtr('order 333333333333 UTR: 444444444444')).toBe('444444444444');
  });
});

describe('parseAmount', () => {
  it('reads tagged amounts in paise', () => {
    expect(parseAmount('sent ₹500')).toBe(50_000);
    expect(parseAmount('Rs. 1,500 done')).toBe(150_000);
    expect(parseAmount('INR 250.50')).toBe(25_050);
    expect(parseAmount('500 rs')).toBe(50_000);
    expect(parseAmount('amount: 750')).toBe(75_000);
    expect(parseAmount('1000/-')).toBe(100_000);
  });
  it('reads a message that is only a number', () => {
    expect(parseAmount(' 300 ')).toBe(30_000);
  });
  it('ignores bare numbers in text and UTRs', () => {
    expect(parseAmount('UTR 412345678901')).toBeNull();
    expect(parseAmount('412345678901')).toBeNull();
    expect(parseAmount('paid on 12 Dec')).toBeNull();
  });
});

describe('names', () => {
  it('reads a requested name or anonymity', () => {
    expect(parseName('UTR 412345678901\nname: Rahul K')).toBe('Rahul K');
    expect(parseName('please keep it anonymous')).toBe('Anonymous');
    expect(parseName('UTR 412345678901')).toBeNull();
  });
  it('shortens WhatsApp profile names', () => {
    expect(publicName('Rahul Krishnan')).toBe('Rahul K.');
    expect(publicName('Ammu')).toBe('Ammu');
    expect(publicName('  ')).toBe('Anonymous');
    expect(publicName(null)).toBe('Anonymous');
  });
});

describe('parseOrganiserEdit', () => {
  it('reads amount, utr and name lines', () => {
    expect(parseOrganiserEdit('500')).toEqual({ amountPaise: 50_000 });
    expect(parseOrganiserEdit('₹1,200')).toEqual({ amountPaise: 120_000 });
    expect(parseOrganiserEdit('utr 412345678901\nname Rahul K\n250')).toEqual({ utr: '412345678901', name: 'Rahul K', amountPaise: 25_000 });
  });
  it('does not take a UTR for an amount', () => {
    expect(parseOrganiserEdit('412345678901')).toBeNull();
    expect(parseOrganiserEdit('thanks')).toBeNull();
  });
});

describe('display', () => {
  it('masks and formats', () => {
    expect(maskUtr('412345678901')).toBe('••••8901');
    expect(maskUtr(null)).toBeNull();
    expect(formatRupees(150_000)).toBe('₹1,500');
    expect(formatRupees(25_050)).toBe('₹250.50');
    expect(formatRupees(1_00_00_000)).toBe('₹1,00,000');
  });
  it('builds a UPI link', () => {
    expect(upiPayLink('spacebar@okaxis', 'Space Bar', 'Fund')).toBe('upi://pay?pa=spacebar%40okaxis&cu=INR&tn=Fund&pn=Space%20Bar');
  });
});

describe('breakdown', () => {
  it('validates items, totals the goal and counts sponsored items as raised', async () => {
    const { parseBreakdown, breakdownGoal, sponsoredRupees, breakdownOf } = await import('@/lib/funding/breakdown');
    const items = parseBreakdown([
      { label: 'First aid', amount_rupees: 500, covered_by: 'Tinkerspace' },
      { label: 'Trophies', amount_rupees: 2000, covered_by: 'Tinkerspace' },
      { label: 'Badminton', amount_rupees: 4000, covered_by: '' },
      { label: ' Football ', amount_rupees: 6000 },
    ]);
    expect(Array.isArray(items)).toBe(true);
    if (!Array.isArray(items)) return;
    expect(items[3]).toEqual({ label: 'Football', amount_rupees: 6000, covered_by: null });
    expect(breakdownGoal(items)).toBe(12_500);
    expect(sponsoredRupees(items)).toBe(2_500);
    expect(breakdownOf(JSON.stringify(items))).toEqual(items);
    expect(breakdownOf('not json')).toEqual([]);
    expect(parseBreakdown([{ label: '', amount_rupees: 5 }])).toHaveProperty('error');
    expect(parseBreakdown([{ label: 'X', amount_rupees: 0 }])).toHaveProperty('error');
    expect(parseBreakdown([{ label: 'X', amount_rupees: 2.5 }])).toHaveProperty('error');
  });
});
