import { describe, expect, it } from 'vitest';
import {
  createKeyring,
  generateKek,
  keyringFromEnv,
  maskSecret,
  needsReseal,
  openCredential,
  parseSealed,
  redactUrl,
  resealIfStale,
  scrubText,
  sealCredential,
  SecretError,
  serializeSealed,
  type CredentialContext,
} from '../src/secrets.js';

const KEK1 = Buffer.alloc(32, 1).toString('base64');
const KEK2 = Buffer.alloc(32, 2).toString('base64');
const ctx: CredentialContext = { tenantId: 'tenant-a', credentialId: 'cred-1', field: 'secretAccessKey' };
const SECRET = 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY';

describe('sealCredential / openCredential', () => {
  it('round-trips', async () => {
    const kr = await createKeyring({ 1: KEK1 });
    const sealed = await sealCredential(kr, SECRET, ctx);
    expect(sealed).toMatchObject({ v: 1, keyVersion: 1 });
    expect(Buffer.from(sealed.iv, 'base64')).toHaveLength(12);
    expect(JSON.stringify(sealed)).not.toContain(SECRET);
    expect(await openCredential(kr, sealed, ctx)).toBe(SECRET);
  });

  it('uses a fresh IV every time', async () => {
    const kr = await createKeyring({ 1: KEK1 });
    const a = await sealCredential(kr, SECRET, ctx);
    const b = await sealCredential(kr, SECRET, ctx);
    expect(a.iv).not.toBe(b.iv);
    expect(a.ct).not.toBe(b.ct);
  });

  it('detects tampering with the ciphertext, IV or key version', async () => {
    const kr = await createKeyring({ 1: KEK1, 2: KEK2 }, 1);
    const s = await sealCredential(kr, SECRET, ctx);
    const ct = Buffer.from(s.ct, 'base64');
    ct[0]! ^= 1;
    await expect(openCredential(kr, { ...s, ct: ct.toString('base64') }, ctx)).rejects.toMatchObject({ code: 'decrypt_failed' });
    const iv = Buffer.from(s.iv, 'base64');
    iv[3]! ^= 0x80;
    await expect(openCredential(kr, { ...s, iv: iv.toString('base64') }, ctx)).rejects.toMatchObject({ code: 'decrypt_failed' });
    // Relabelling the row's key version changes the AAD (and the key): fails.
    await expect(openCredential(kr, { ...s, keyVersion: 2 }, ctx)).rejects.toMatchObject({ code: 'decrypt_failed' });
  });

  it('binds the ciphertext to tenant, credential and field (AAD)', async () => {
    const kr = await createKeyring({ 1: KEK1 });
    const s = await sealCredential(kr, SECRET, ctx);
    for (const other of [
      { ...ctx, tenantId: 'tenant-b' },
      { ...ctx, credentialId: 'cred-2' },
      { ...ctx, field: 'accessKeyId' },
    ]) {
      await expect(openCredential(kr, s, other)).rejects.toBeInstanceOf(SecretError);
    }
  });

  it('rejects ambiguous context values', async () => {
    const kr = await createKeyring({ 1: KEK1 });
    await expect(sealCredential(kr, SECRET, { ...ctx, tenantId: 'a|b' })).rejects.toMatchObject({ code: 'bad_context' });
    await expect(sealCredential(kr, SECRET, { ...ctx, field: '' })).rejects.toMatchObject({ code: 'bad_context' });
  });

  it('fails with the wrong KEK', async () => {
    const s = await sealCredential(await createKeyring({ 1: KEK1 }), SECRET, ctx);
    await expect(openCredential(await createKeyring({ 1: KEK2 }), s, ctx)).rejects.toMatchObject({ code: 'decrypt_failed' });
  });

  it('error messages never contain the secret, key or context', async () => {
    const kr = await createKeyring({ 1: KEK1 });
    const s = await sealCredential(kr, SECRET, ctx);
    const e = (await openCredential(kr, s, { ...ctx, tenantId: "tenant-b" }).catch((x: unknown) => x)) as Error;
    const text = `${e.message} ${e.stack ?? ''} ${JSON.stringify(e)}`;
    for (const needle of [SECRET, KEK1, 'tenant-a', 'tenant-b', s.ct]) expect(text).not.toContain(needle);
  });
});

describe('keyring and rotation', () => {
  it('rejects KEKs that are not 32 bytes', async () => {
    await expect(createKeyring({ 1: Buffer.alloc(16).toString('base64') })).rejects.toMatchObject({ code: 'bad_kek' });
    await expect(createKeyring({ 1: 'not base64!!' })).rejects.toMatchObject({ code: 'bad_kek' });
    await expect(createKeyring({})).rejects.toMatchObject({ code: 'bad_kek' });
  });

  it('reads CRED_KEK_V* from an env and picks the newest as current', async () => {
    const kr = await keyringFromEnv({ CRED_KEK_V1: KEK1, CRED_KEK_V2: KEK2, OTHER: 'x', CRED_KEK_VX: KEK1 });
    expect(kr.current).toBe(2);
    expect(kr.versions).toEqual([1, 2]);
  });

  it('decrypts old rows with their version, writes new ones with the current KEK, re-seals lazily', async () => {
    const v1 = await createKeyring({ 1: KEK1 });
    const old = await sealCredential(v1, SECRET, ctx);
    const both = await createKeyring({ 1: KEK1, 2: KEK2 });
    expect(await openCredential(both, old, ctx)).toBe(SECRET);
    expect(needsReseal(both, old)).toBe(true);
    const fresh = await resealIfStale(both, old, ctx);
    expect(fresh?.keyVersion).toBe(2);
    expect(await resealIfStale(both, fresh!, ctx)).toBeNull();
    // After V1 is retired, only the re-sealed row opens.
    const v2only = await createKeyring({ 2: KEK2 });
    expect(await openCredential(v2only, fresh!, ctx)).toBe(SECRET);
    await expect(openCredential(v2only, old, ctx)).rejects.toMatchObject({ code: 'unknown_key_version' });
  });

  it('serialises to one column and back', async () => {
    const kr = await createKeyring({ 1: KEK1 });
    const s = await sealCredential(kr, SECRET, ctx);
    const text = serializeSealed(s);
    expect(text).toMatch(/^v1\.1\./);
    expect(parseSealed(text)).toEqual(s);
    expect(() => parseSealed('v2.1.a.b')).toThrow(SecretError);
  });

  it('generateKek makes 32 random bytes', async () => {
    const a = generateKek();
    expect(Buffer.from(a, 'base64')).toHaveLength(32);
    expect(a).not.toBe(generateKek());
    await expect(createKeyring({ 1: a })).resolves.toBeTruthy();
  });
});

describe('display and log helpers', () => {
  it('masks secrets', () => {
    expect(maskSecret('AKIAIOSFODNN7EXAMPLE')).toBe('••••••••MPLE');
    expect(maskSecret('short')).toBe('••••••••');
    expect(maskSecret('')).toBe('');
    expect(maskSecret(undefined)).toBe('');
  });

  it('redacts signatures and credentials from URLs', () => {
    const url =
      'https://b.s3.amazonaws.com/k.webp?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIA%2F20261202&X-Amz-Signature=abcdef&X-Amz-Security-Token=tok';
    const out = redactUrl(url);
    expect(out).not.toContain('abcdef');
    expect(out).not.toContain('AKIA');
    expect(out).not.toContain('tok');
    expect(out).toContain('X-Amz-Algorithm=AWS4-HMAC-SHA256');
    expect(redactUrl('https://acct.blob.core.windows.net/c/b?sv=1&sig=SECRETSIG%3D')).not.toContain('SECRETSIG');
  });

  it('scrubs free text', () => {
    const text = `Authorization: AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20261202/auto/s3/aws4_request, SignedHeaders=host, Signature=${'a'.repeat(64)}
SharedKey acct:Zm9vYmFy+/= then https://x/y?X-Amz-Signature=deadbeef&sig=zzz and key AKIAIOSFODNN7EXAMPLE and my ${SECRET}`;
    const out = scrubText(text, [SECRET]);
    for (const needle of ['AKIAIOSFODNN7EXAMPLE', 'a'.repeat(64), 'Zm9vYmFy', 'deadbeef', 'sig=zzz', SECRET]) expect(out).not.toContain(needle);
  });
});
