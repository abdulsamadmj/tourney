/**
 * SigV4 against AWS's published vectors, through aws4fetch exactly as the S3 driver calls it
 * (explicit service and region, fixed clock).
 *
 * 1. The generic SigV4 test suite (`AKIDEXAMPLE`, 20150830T123600Z, us-east-1, service `service`).
 * 2. The S3 examples from "Signature Calculations for the Authorization Header" and "Query String
 *    Authentication" (`AKIAIOSFODNN7EXAMPLE`, 20130524T000000Z), including the driver's own presign.
 */
import { AwsV4Signer } from 'aws4fetch';
import { describe, expect, it } from 'vitest';
import { createDriver } from '../src/index.js';
import { computeSignature } from './fakes/sigv4.js';

const SUITE = { accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY' };
const SUITE_DATE = '20150830T123600Z';

async function suiteAuth(method: string, path: string, body?: string) {
  const s = new AwsV4Signer({
    method,
    url: `https://example.amazonaws.com${path}`,
    headers: {},
    body,
    ...SUITE,
    service: 'service',
    region: 'us-east-1',
    datetime: SUITE_DATE,
  });
  return (await s.sign()).headers.get('authorization');
}

describe('AWS SigV4 test suite (AKIDEXAMPLE)', () => {
  const cases: [name: string, method: string, path: string, signature: string][] = [
    ['get-vanilla', 'GET', '/', '5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31'],
    ['get-vanilla-query-order-key-case', 'GET', '/?Param2=value2&Param1=value1', 'b97d918cfa904a5beff61c982a1b6f458b799221646efd99d3219ec94cdf2500'],
    ['get-vanilla-empty-query-key', 'GET', '/?Param1=value1', 'a67d582fa61cc504c4bae71f336f98b97f1ea3c7a6bfe1b6e45aec72011b9aeb'],
    ['post-vanilla', 'POST', '/', '5da7c1a2acd57cee7505fc6676e4e544621c30862966e37dddb68e92efbe5d6b'],
    ['post-vanilla-query', 'POST', '/?Param1=value1', '28038455d6de14eafc1f9222cf5aa6f1a96197d7deb8263271d420d138af7f11'],
  ];
  for (const [name, method, path, signature] of cases) {
    it(name, async () => {
      expect(await suiteAuth(method, path)).toBe(
        `AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=${signature}`,
      );
    });
  }
});

const S3 = { accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY' };
const S3_DATE = '20130524T000000Z';
const EMPTY_SHA = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

async function s3Sign(method: string, path: string, headers: Record<string, string>, extra: { signQuery?: boolean } = {}) {
  const s = new AwsV4Signer({
    method,
    url: `https://examplebucket.s3.amazonaws.com${path}`,
    headers,
    ...S3,
    service: 's3',
    region: 'us-east-1',
    datetime: S3_DATE,
    allHeaders: true,
    ...extra,
  });
  return s.sign();
}

describe('AWS S3 SigV4 examples (AKIAIOSFODNN7EXAMPLE)', () => {
  it('GET Object with Range', async () => {
    const r = await s3Sign('GET', '/test.txt', { range: 'bytes=0-9', 'x-amz-content-sha256': EMPTY_SHA });
    expect(r.headers.get('authorization')).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41',
    );
  });

  it('PUT Object with Date and storage class', async () => {
    const r = await s3Sign('PUT', '/test%24file.text', {
      date: 'Fri, 24 May 2013 00:00:00 GMT',
      'x-amz-storage-class': 'REDUCED_REDUNDANCY',
      'x-amz-content-sha256': '44ce7dd67c959e0d3524ffac1771dfbba87d2b6b4b4e99e42034a8b803f8b072',
    });
    expect(r.headers.get('authorization')).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=date;host;x-amz-content-sha256;x-amz-date;x-amz-storage-class, Signature=98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd',
    );
  });

  it('GET Bucket lifecycle (empty query value)', async () => {
    const r = await s3Sign('GET', '/?lifecycle', { 'x-amz-content-sha256': EMPTY_SHA });
    expect(r.headers.get('authorization')).toContain('Signature=fea454ca298b7da1c68078a5d1bdbfbbe0d65c699e0f91ac7a200a0136783543');
  });

  it('GET Bucket (list objects)', async () => {
    const r = await s3Sign('GET', '/?max-keys=2&prefix=J', { 'x-amz-content-sha256': EMPTY_SHA });
    expect(r.headers.get('authorization')).toContain('Signature=34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7');
  });

  it('presigned GET (query string auth) through the S3 driver', async () => {
    const d = createDriver(
      {
        kind: 's3',
        provider: 'aws',
        endpoint: 'https://s3.amazonaws.com',
        region: 'us-east-1',
        addressing: 'virtual',
        bucket: 'examplebucket',
        ...S3,
      },
      { now: () => new Date('2013-05-24T00:00:00Z') },
    );
    const url = new URL(await d.presignGet!('test.txt', { expiresIn: 86400 }));
    expect(url.host).toBe('examplebucket.s3.amazonaws.com');
    expect(url.searchParams.get('X-Amz-Credential')).toBe('AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request');
    expect(url.searchParams.get('X-Amz-SignedHeaders')).toBe('host');
    expect(url.searchParams.get('X-Amz-Signature')).toBe('aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404');
  });

  it('the fake server’s independent verifier agrees with the same vector', () => {
    const { signature } = computeSignature({
      method: 'GET',
      rawPath: '/test.txt',
      rawQuery: '',
      headers: new Headers({ range: 'bytes=0-9', 'x-amz-content-sha256': EMPTY_SHA, 'x-amz-date': S3_DATE }),
      host: 'examplebucket.s3.amazonaws.com',
      signedHeaders: ['host', 'range', 'x-amz-content-sha256', 'x-amz-date'],
      payloadHash: EMPTY_SHA,
      amzDate: S3_DATE,
      region: 'us-east-1',
      service: 's3',
      secret: S3.secretAccessKey,
    });
    expect(signature).toBe('f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41');
  });
});
