/**
 * The WhatsApp hand-off of a captain link (Teams page): the prefilled message and the wa.me URL.
 */
import { describe, expect, it } from 'vitest';
import { captainLinkMessage, captainWhatsAppShareUrl, captainWhatsAppUrl } from '../lib/captainLinkMessage';
import { whatsappUrl } from '../lib/phone';

const URL_ = 'https://tourney.example/invite#AbC-_123';

describe('captainLinkMessage', () => {
  it('greets the captain by name and names the tournament, the team and the link', () => {
    const text = captainLinkMessage({ captainName: 'Aibel', tournamentName: 'Tourney Cup 2026', teamName: 'Mavericks FC', url: URL_ });
    expect(text.startsWith(`Hi Aibel, here is your captain link for Tourney Cup 2026 (Mavericks FC): ${URL_}`)).toBe(true);
    expect(text).toMatch(/keep it private/);
  });

  it('reads well without a name, team or tournament name', () => {
    expect(captainLinkMessage({ captainName: '  ', tournamentName: '', url: URL_ }).split('\n')[0]).toBe(
      `Hi, here is your captain link for the tournament: ${URL_}`,
    );
    expect(captainLinkMessage({ captainName: null, tournamentName: undefined, teamName: null, url: URL_ }).split('\n')[0]).toBe(
      `Hi, here is your captain link for the tournament: ${URL_}`,
    );
  });
});

describe('captainWhatsAppUrl / whatsappUrl with text', () => {
  it('opens the captain chat with the message URL-encoded, the link intact after decoding', () => {
    const href = captainWhatsAppUrl('+919876543210', { captainName: 'Aibel', tournamentName: 'Cup & Co #1', teamName: 'A/B', url: URL_ })!;
    const u = new URL(href);
    expect(u.origin + u.pathname).toBe('https://wa.me/919876543210');
    const text = u.searchParams.get('text')!;
    expect(text).toContain(URL_);
    expect(text).toContain('Cup & Co #1 (A/B)');
    // The fragment of the link and the & / # of the name are encoded, so nothing leaks out of ?text=.
    expect(href).not.toContain('#');
    expect(href.split('?text=')[1]).toBe(encodeURIComponent(text));
    expect(u.hash).toBe('');
  });

  it('is null without a usable phone; no text keeps the plain chat link', () => {
    const input = { captainName: 'A', tournamentName: 'T', url: URL_ };
    expect(captainWhatsAppUrl(null, input)).toBeNull();
    expect(captainWhatsAppUrl('', input)).toBeNull();
    expect(captainWhatsAppUrl('+123', input)).toBeNull();
    expect(whatsappUrl('+919876543210')).toBe('https://wa.me/919876543210');
    expect(whatsappUrl('+919876543210', '')).toBe('https://wa.me/919876543210');
    expect(whatsappUrl('+919876543210', 'Hi there')).toBe('https://wa.me/919876543210?text=Hi%20there');
  });
});

describe('captainWhatsAppShareUrl', () => {
  const input = { captainName: 'Aibel', tournamentName: 'SpaceBar Cup', teamName: 'Mavericks FC', url: 'https://t.example/invite#abc' };
  it("goes to the captain's chat when a number is saved", () => {
    expect(captainWhatsAppShareUrl('+919876543210', input)).toMatch(/^https:\/\/wa\.me\/919876543210\?text=/);
  });
  it("opens WhatsApp's share sheet with the message when there is no usable number", () => {
    for (const phone of [null, '', '+12']) {
      const url = new URL(captainWhatsAppShareUrl(phone, input));
      expect(url.origin + url.pathname).toBe('https://wa.me/');
      expect(url.searchParams.get('text')).toContain('https://t.example/invite#abc');
    }
  });
});
