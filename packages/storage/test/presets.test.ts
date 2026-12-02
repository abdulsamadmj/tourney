import { describe, expect, it } from 'vitest';
import {
  buildStorageConfig,
  listProviderPresets,
  PROVIDER_FACTS,
  providerPreset,
  renderCorsSnippet,
  renderPolicy,
  renderPublicPolicy,
  validateEndpoint,
  type ProviderId,
  type S3Config,
} from '../src/index.js';

const ALL: ProviderId[] = ['r2', 'aws', 'b2', 'wasabi', 'spaces', 'gcs', 'minio', 'supabase', 'hetzner', 'oci', 'linode', 'scaleway', 'generic', 'azure'];

describe('provider presets', () => {
  it('cover every provider in the report, as plain JSON', () => {
    const list = listProviderPresets();
    expect(list.map((p) => p.id).sort()).toEqual([...ALL].sort());
    expect(JSON.parse(JSON.stringify(list))).toEqual(list);
    expect(listProviderPresets({ includeExperimental: false }).every((p) => p.tier !== 'experimental')).toBe(true);
  });

  it('use the report’s launch tiers', () => {
    const tier = (id: ProviderId) => providerPreset(id).tier;
    for (const id of ['r2', 'b2', 'aws', 'spaces', 'wasabi'] as const) expect(tier(id)).toBe('launch');
    for (const id of ['supabase', 'minio', 'generic'] as const) expect(tier(id)).toBe('second');
    for (const id of ['gcs', 'azure'] as const) expect(tier(id)).toBe('experimental');
    for (const id of ALL) expect(tier(id)).toBe(PROVIDER_FACTS[id].tier);
  });

  for (const id of ALL) {
    describe(id, () => {
      const p = providerPreset(id);
      it('has labelled fields with plain-language hints', () => {
        expect(p.name.length).toBeGreaterThan(2);
        expect(p.fields.length).toBeGreaterThan(2);
        for (const f of p.fields) {
          expect(f.label.length).toBeGreaterThan(2);
          expect(f.hint.length).toBeGreaterThan(15);
          if (f.secret) expect(f.type).toBe('password');
        }
        expect(p.fields.some((f) => f.secret)).toBe(true);
      });
      it('has numbered setup steps and a docs link', () => {
        expect(p.steps.length).toBeGreaterThan(0);
        p.steps.forEach((s, i) => expect(s.n).toBe(i + 1));
        expect(p.docsUrl).toMatch(/^https:\/\//);
        expect(p.pasteBack.length).toBeGreaterThan(0);
      });
      it('has a CORS entry and, where keys are policy-scoped, a policy', () => {
        expect(p.cors.note.length).toBeGreaterThan(10);
        if (p.cors.format !== 'none') expect(p.cors.template).toContain('<APP_ORIGIN>');
        if (p.policy) expect(p.policy.template).toContain('<BUCKET>');
      });
    });
  }

  it('carries the report’s warning badges', () => {
    const badge = (id: ProviderId) => providerPreset(id).badges.map((b) => b.text).join(' ');
    expect(badge('supabase')).toContain('every bucket in your Supabase project');
    expect(badge('wasabi')).toContain('support ticket');
    expect(badge('wasabi')).toContain('90 days');
    expect(badge('b2')).toContain('payment method');
    expect(badge('r2')).toContain('r2.dev');
    expect(badge('minio')).toContain('technical');
    expect(badge('generic')).toContain('technical');
    expect(badge('azure')).toContain('expires');
  });

  it('marks unverified steps the way the report does', () => {
    expect(providerPreset('aws').steps.filter((s) => s.unverified).map((s) => s.n)).toEqual([1, 4]);
    expect(providerPreset('supabase').steps.every((s, i) => i === 2 || s.unverified)).toBe(true);
    expect(providerPreset('gcs').unverified).toContain('Least-privilege role (roles/storage.objectUser)');
  });

  it('returns copies that callers can mutate safely', () => {
    const a = providerPreset('r2');
    a.name = 'changed';
    expect(providerPreset('r2').name).toBe('Cloudflare R2');
  });

  it('endpoint templates produce hosts that pass the provider allowlist', () => {
    const samples: Partial<Record<ProviderId, Record<string, string>>> = {
      r2: { accountId: '0123456789abcdef0123456789abcdef', jurisdictionDot: '' },
      aws: { region: 'eu-west-2' },
      wasabi: { region: 'eu-central-1' },
      spaces: { region: 'fra1' },
      gcs: {},
      supabase: { projectRef: 'abcdefghijklmnopqrst' },
      hetzner: { region: 'hel1' },
      oci: { namespace: 'ns1', region: 'eu-frankfurt-1' },
      linode: { region: 'fr-par-1' },
      scaleway: { region: 'pl-waw' },
    };
    for (const [id, values] of Object.entries(samples) as [ProviderId, Record<string, string>][]) {
      const url = providerPreset(id).endpoint.template!.replace(/\{(\w+)\}/g, (_m, k: string) => values[k] ?? '');
      const r = validateEndpoint(url, { provider: id });
      expect(r.ok, `${id}: ${url}`).toBe(true);
    }
  });
});

describe('buildStorageConfig', () => {
  const keys = { accessKeyId: 'AKID', secretAccessKey: 'SECRET' };

  it('R2: account id -> endpoint, region auto, path-style', () => {
    const r = buildStorageConfig('r2', { accountId: '0123456789ABCDEF0123456789ABCDEF', bucket: 'photos', keyPrefix: 'tourney', publicBaseUrl: 'https://photos.example.com/', ...keys });
    expect(r).toEqual({
      ok: true,
      value: {
        kind: 's3',
        provider: 'r2',
        endpoint: 'https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com',
        region: 'auto',
        addressing: 'path',
        bucket: 'photos',
        accessKeyId: 'AKID',
        secretAccessKey: 'SECRET',
        keyPrefix: 'tourney/',
        publicBaseUrl: 'https://photos.example.com',
        aclPublicRead: false,
      },
    });
  });

  it('B2: region parsed from the pasted endpoint', () => {
    const r = buildStorageConfig('b2', { endpoint: ' https://s3.eu-central-003.backblazeb2.com/ ', bucket: 'photos', ...keys });
    expect(r.ok && (r.value as S3Config).region).toBe('eu-central-003');
  });

  it('Spaces: ACL on only with public links; can be forced off', () => {
    const priv = buildStorageConfig('spaces', { region: 'ams3', bucket: 'p', ...keys });
    expect(priv.ok && (priv.value as S3Config).aclPublicRead).toBe(false);
    const pub = buildStorageConfig('spaces', { region: 'ams3', bucket: 'p', publicBaseUrl: 'https://p.ams3.cdn.digitaloceanspaces.com', ...keys });
    expect(pub.ok && (pub.value as S3Config).aclPublicRead).toBe(true);
    const off = buildStorageConfig('spaces', { region: 'ams3', bucket: 'p', publicBaseUrl: 'https://p.ams3.cdn.digitaloceanspaces.com', aclPublicRead: false, ...keys });
    expect(off.ok && (off.value as S3Config).aclPublicRead).toBe(false);
  });

  it('Supabase keeps the required /storage/v1/s3 path', () => {
    const r = buildStorageConfig('supabase', { projectRef: 'abcdefghijklmnopqrst', region: 'us-east-1', bucket: 'photos', ...keys });
    expect(r.ok && (r.value as S3Config).endpoint).toBe('https://abcdefghijklmnopqrst.storage.supabase.co/storage/v1/s3');
  });

  it('Azure: SAS URL for the right account only', () => {
    const sas = 'sv=2022-11-02&sp=racwdl&se=2099-01-01T00:00:00Z&sig=abc%3D';
    const ok = buildStorageConfig('azure', { accountName: 'TourneyPhotos', container: 'tourney', sasToken: `https://tourneyphotos.blob.core.windows.net/tourney?${sas}` });
    expect(ok).toMatchObject({ ok: true, value: { kind: 'azure', accountName: 'tourneyphotos', auth: { type: 'sas' } } });
    const wrong = buildStorageConfig('azure', { accountName: 'tourneyphotos', container: 'tourney', sasToken: `https://evil.blob.core.windows.net/x?${sas}` });
    expect(wrong.ok).toBe(false);
  });

  it.each([
    ['r2', { accountId: 'not-hex', bucket: 'p' }, 'endpoint_wrong_provider'],
    ['b2', { endpoint: 'https://s3.us-west-004.backblazeb2.com/photos', bucket: 'photos' }, 'endpoint_has_bucket'],
    ['generic', { endpoint: 'https://192.168.1.10', bucket: 'p' }, 'endpoint_ip_literal'],
    ['generic', { endpoint: 'https://tourney.example.org', bucket: 'p' }, 'endpoint_own_host'],
    ['minio', { endpoint: 'http://minio.example.com', bucket: 'p' }, 'endpoint_not_https'],
    ['aws', { bucket: 'p' }, 'wrong_region'],
    ['aws', { region: 'eu-west-2' }, 'no_such_bucket'],
    ['r2', { accountId: '0123456789abcdef0123456789abcdef', bucket: 'p', publicBaseUrl: 'https://localhost/x' }, 'endpoint_private_host'],
  ] as const)('%s rejects %j with %s', (provider, input, hint) => {
    const r = buildStorageConfig(provider, { ...input, ...keys }, { blockedHosts: ['tourney.example.org'] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBe(hint);
  });

  it('requires both keys', () => {
    const r = buildStorageConfig('r2', { accountId: '0123456789abcdef0123456789abcdef', bucket: 'p', accessKeyId: 'A', secretAccessKey: '  ' });
    expect(r.ok).toBe(false);
  });
});

describe('snippets', () => {
  it('fills bucket and folder into the least-privilege policy', () => {
    const p = JSON.parse(renderPolicy('aws', { bucket: 'photos', keyPrefix: 'tourney' })!);
    expect(p.Statement[0]).toMatchObject({ Action: 's3:ListBucket', Resource: 'arn:aws:s3:::photos', Condition: { StringLike: { 's3:prefix': ['tourney/*'] } } });
    expect(p.Statement[1]).toEqual({ Effect: 'Allow', Action: ['s3:PutObject', 's3:GetObject', 's3:DeleteObject'], Resource: 'arn:aws:s3:::photos/tourney/*' });
    const whole = JSON.parse(renderPolicy('wasabi', { bucket: 'photos' })!);
    expect(whole.Statement[0].Condition).toBeUndefined();
    expect(whole.Statement[1].Resource).toBe('arn:aws:s3:::photos/*');
    expect(renderPolicy('r2', { bucket: 'x' })).toBeNull();
    expect(JSON.parse(renderPublicPolicy('aws', { bucket: 'photos' })!).Statement[0].Principal).toBe('*');
  });

  it('renders CORS in each provider’s format with the origin filled in', () => {
    const json = renderCorsSnippet('r2', 'https://app.example.com/some/path');
    expect(JSON.parse(json.snippet!)[0]).toMatchObject({ AllowedOrigins: ['https://app.example.com'], AllowedMethods: ['GET', 'HEAD', 'PUT'], ExposeHeaders: ['ETag'], MaxAgeSeconds: 3600 });
    expect(renderCorsSnippet('b2', 'https://app.example.com').snippet).toContain('<AllowedOrigin>https://app.example.com</AllowedOrigin>');
    expect(JSON.parse(renderCorsSnippet('gcs', 'https://app.example.com').snippet!)[0].origin).toEqual(['https://app.example.com']);
    expect(renderCorsSnippet('azure', 'https://app.example.com').snippet).toContain('x-ms-blob-type');
    expect(renderCorsSnippet('supabase', 'https://app.example.com')).toMatchObject({ format: 'none', snippet: null });
    expect(() => renderCorsSnippet('r2', 'not a url')).toThrow();
  });
});
