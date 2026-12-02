import { describe, expect, it } from 'vitest';
import {
  INVITE_SESSION_DAYS,
  INVITE_TTL_DAYS,
  INSERT_INVITES_SQL,
  hashInviteToken,
  inviteJson,
  inviteState,
  inviteUrl,
  isInviteToken,
  isPlaceholderEmail,
  makeInvite,
  newInviteToken,
  placeholderEmail,
} from '../auth/invite';
import { SESSION_COOKIE, clearSessionCookie, sessionCookie } from '../auth/session';

describe('invite tokens', () => {
  it('are 32 random bytes in base64url (43 chars) and never repeat', () => {
    const a = newInviteToken();
    const b = newInviteToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a).not.toBe(b);
    expect(isInviteToken(a)).toBe(true);
  });

  it('shape check rejects garbage before any database lookup', () => {
    expect(isInviteToken('')).toBe(false);
    expect(isInviteToken('short')).toBe(false);
    expect(isInviteToken('a'.repeat(44))).toBe(false);
    expect(isInviteToken('a'.repeat(42) + '=')).toBe(false);
    expect(isInviteToken('a'.repeat(42) + '/')).toBe(false);
    expect(isInviteToken(null)).toBe(false);
    expect(isInviteToken(42)).toBe(false);
  });

  it('are stored only as a SHA-256 hex digest (deterministic, not the token)', async () => {
    const token = newInviteToken();
    const h1 = await hashInviteToken(token);
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
    expect(h1).toBe(await hashInviteToken(token));
    expect(h1).not.toContain(token);
    expect(await hashInviteToken(newInviteToken())).not.toBe(h1);
    // Known vector: SHA-256("abc")
    expect(await hashInviteToken('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('put the token in the URL fragment, never the path or query', () => {
    const url = inviteUrl('https://tourney.example.workers.dev/', 'tok_EN-123');
    expect(url).toBe('https://tourney.example.workers.dev/invite#tok_EN-123');
    const parsed = new URL(url);
    expect(parsed.pathname).toBe('/invite');
    expect(parsed.search).toBe('');
    expect(parsed.hash).toBe('#tok_EN-123');
  });
});

describe('invite validity', () => {
  const now = Date.parse('2026-12-02T12:00:00.000Z');

  it('a fresh invite expires after 30 days and its hash matches its token', async () => {
    const inv = await makeInvite('user-1', new Date(now));
    expect(INVITE_TTL_DAYS).toBe(30);
    expect(Date.parse(inv.expiresAt) - now).toBe(30 * 86_400_000);
    expect(inv.tokenHash).toBe(await hashInviteToken(inv.token));
    expect(inviteState({ revoked_at: null, expires_at: inv.expiresAt }, now)).toBe('active');
    expect(inviteJson(inv)).toEqual({ id: inv.id, user_id: 'user-1', token_hash: inv.tokenHash, created_at: inv.createdAt, expires_at: inv.expiresAt });
    expect(JSON.stringify(inviteJson(inv))).not.toContain(inv.token);
  });

  it('is reusable while active: state does not depend on use', () => {
    const row = { revoked_at: null, expires_at: '2026-12-20T00:00:00.000Z' };
    expect(inviteState(row, now)).toBe('active');
    expect(inviteState(row, now + 86_400_000)).toBe('active');
  });

  it('expires at expires_at', () => {
    expect(inviteState({ revoked_at: null, expires_at: '2026-12-02T12:00:00.000Z' }, now)).toBe('expired');
    expect(inviteState({ revoked_at: null, expires_at: '2026-12-02T11:59:59.999Z' }, now)).toBe('expired');
    expect(inviteState({ revoked_at: null, expires_at: 'not a date' }, now)).toBe('expired');
  });

  it('revoked wins over not-yet-expired', () => {
    expect(inviteState({ revoked_at: '2026-12-01T00:00:00.000Z', expires_at: '2027-01-01T00:00:00.000Z' }, now)).toBe('revoked');
  });

  it('bulk insert takes one JSON parameter (D1 batch-friendly, no 100-parameter limit)', () => {
    expect(INSERT_INVITES_SQL.match(/\?/g)).toHaveLength(1);
    expect(INSERT_INVITES_SQL).toContain('json_each(?)');
  });

  it('captains without an email get an unroutable placeholder that is hidden in the API', () => {
    const e = placeholderEmail('abc');
    expect(e).toBe('abc@invite.invalid');
    expect(isPlaceholderEmail(e)).toBe(true);
    expect(isPlaceholderEmail('cap@club.com')).toBe(false);
    expect(isPlaceholderEmail(null)).toBe(false);
  });
});

describe('session cookie from an invite', () => {
  const maxAge = INVITE_SESSION_DAYS * 86400;

  it('is HttpOnly, SameSite=Strict, Path=/, Secure, and lives 30 days', () => {
    const c = sessionCookie(new Request('https://tourney.example.workers.dev/api/auth/invite'), 'TOKEN', maxAge);
    expect(c.startsWith(`${SESSION_COOKIE}=TOKEN;`)).toBe(true);
    expect(c).toContain('HttpOnly');
    expect(c).toContain('SameSite=Strict');
    expect(c).toContain('Path=/');
    expect(c).toContain('Secure');
    expect(c).toContain(`Max-Age=${30 * 86400}`);
  });

  it('drops Secure only on plain-http localhost (wrangler dev)', () => {
    expect(sessionCookie(new Request('http://localhost:8787/api/auth/invite'), 'T', maxAge)).not.toContain('Secure');
    expect(sessionCookie(new Request('http://127.0.0.1:8787/api/auth/invite'), 'T', maxAge)).not.toContain('Secure');
    expect(sessionCookie(new Request('http://tourney.example.com/api/auth/invite'), 'T', maxAge)).toContain('Secure');
  });

  it('logout clears it', () => {
    const c = clearSessionCookie(new Request('https://tourney.example.workers.dev/api/auth/logout'));
    expect(c).toContain(`${SESSION_COOKIE}=;`);
    expect(c).toContain('Max-Age=0');
  });
});
