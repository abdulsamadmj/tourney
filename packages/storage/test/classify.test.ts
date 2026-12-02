/**
 * classifyError mapping, using representative provider error bodies (S3, R2, B2, GCS XML API,
 * Supabase, Azure). Bodies are written from the providers' documented formats, not recorded live.
 */
import { describe, expect, it } from 'vitest';
import { classifyError, HINTS, renderHint, StorageError, STORAGE_ERROR_CODES } from '../src/index.js';
import { parseErrorXml } from '../src/xml.js';

const FIXTURES = {
  awsAccessDenied: '<?xml version="1.0" encoding="UTF-8"?><Error><Code>AccessDenied</Code><Message>Access Denied</Message><RequestId>X</RequestId><HostId>Y</HostId></Error>',
  awsWrongRegion:
    '<?xml version="1.0" encoding="UTF-8"?><Error><Code>AuthorizationHeaderMalformed</Code><Message>the region \'us-east-1\' is wrong; expecting \'eu-west-2\'</Message><Region>eu-west-2</Region><RequestId>X</RequestId></Error>',
  awsRedirect:
    '<Error><Code>PermanentRedirect</Code><Message>The bucket you are attempting to access must be addressed using the specified endpoint.</Message><Endpoint>photos.s3.ap-southeast-2.amazonaws.com</Endpoint><Bucket>photos</Bucket></Error>',
  r2Checksum: '<?xml version="1.0" encoding="UTF-8"?><Error><Code>NotImplemented</Code><Message>Header \'x-amz-checksum-crc32\' with value \'AAAA\' not implemented</Message></Error>',
  r2Expired: '<Error><Code>ExpiredRequest</Code><Message>Request has expired</Message></Error>',
  b2Unsupported: '<Error><Code>InvalidArgument</Code><Message>Unsupported header \'x-amz-checksum-crc32\' received for this API call.</Message></Error>',
  gcsInvalidKey: "<?xml version='1.0' encoding='UTF-8'?><Error><Code>InvalidAccessKeyId</Code><Message>The Google Cloud Storage access key Id you provided does not exist in our records.</Message></Error>",
  supabaseNoBucket: '<Error><Code>NoSuchBucket</Code><Message>Bucket not found</Message><BucketName>photos</BucketName></Error>',
  azureAuth:
    '<?xml version="1.0" encoding="utf-8"?><Error><Code>AuthenticationFailed</Code><Message>Server failed to authenticate the request.</Message><AuthenticationErrorDetail>Signed expiry time [Wed, 01 Jan 2020 00:00:00 GMT] must be after signed start time</AuthenticationErrorDetail></Error>',
  hostile: '<Error><Code>Bad Code<script></Code><Region>eu west 2 <b></Region></Error>',
};

describe('parseErrorXml', () => {
  it('extracts code, region, endpoint and bucket', () => {
    expect(parseErrorXml(FIXTURES.awsWrongRegion)).toMatchObject({ code: 'AuthorizationHeaderMalformed', region: 'eu-west-2' });
    expect(parseErrorXml(FIXTURES.awsRedirect)).toMatchObject({ code: 'PermanentRedirect', endpoint: 'photos.s3.ap-southeast-2.amazonaws.com', bucket: 'photos' });
    expect(parseErrorXml(FIXTURES.supabaseNoBucket)).toMatchObject({ code: 'NoSuchBucket', bucket: 'photos' });
  });
  it('drops anything that is not a plain token', () => {
    expect(parseErrorXml(FIXTURES.hostile)).toEqual({ code: undefined, region: undefined, endpoint: undefined, bucket: undefined, authDetail: undefined });
    expect(parseErrorXml('not xml')).toEqual({});
  });
});

describe('classifyError', () => {
  const table: [status: number, code: string | undefined, expected: string, hint: string][] = [
    [403, 'InvalidAccessKeyId', 'auth', 'invalid_access_key'],
    [403, 'SignatureDoesNotMatch', 'auth', 'signature_mismatch'],
    [403, 'AccessDenied', 'auth', 'access_denied'],
    [401, 'Unauthorized', 'auth', 'invalid_access_key'],
    [403, 'RequestTimeTooSkewed', 'auth', 'clock_skew'],
    [403, 'ExpiredRequest', 'auth', 'presign_expired'],
    [403, 'AuthenticationFailed', 'auth', 'signature_mismatch'],
    [403, 'AuthorizationPermissionMismatch', 'auth', 'access_denied'],
    [404, 'NoSuchKey', 'not_found', 'not_found'],
    [404, 'BlobNotFound', 'not_found', 'not_found'],
    [404, 'NoSuchBucket', 'misconfig', 'no_such_bucket'],
    [404, 'ContainerNotFound', 'misconfig', 'no_such_bucket'],
    [301, 'PermanentRedirect', 'misconfig', 'redirect'],
    [400, 'AuthorizationHeaderMalformed', 'misconfig', 'redirect'],
    [400, 'AccessControlListNotSupported', 'misconfig', 'acl_not_supported'],
    [400, 'InvalidArgument', 'misconfig', 'invalid_request'],
    [501, 'NotImplemented', 'unsupported', 'unsupported'],
    [400, 'EntityTooLarge', 'invalid', 'upload_too_large'],
    [403, 'QuotaExceeded', 'quota', 'quota_exceeded'],
    [507, undefined, 'quota', 'quota_exceeded'],
    [503, 'SlowDown', 'throttled', 'throttled'],
    [429, undefined, 'throttled', 'throttled'],
    [503, 'ServerBusy', 'throttled', 'throttled'],
    [500, 'InternalError', 'unavailable', 'provider_unavailable'],
    [502, undefined, 'unavailable', 'provider_unavailable'],
    [403, undefined, 'auth', 'access_denied'],
    [404, undefined, 'not_found', 'not_found'],
    [302, undefined, 'misconfig', 'redirect'],
    [418, undefined, 'misconfig', 'invalid_request'],
    [400, 'SomethingNew', 'misconfig', 'invalid_request'],
  ];
  for (const [status, code, expected, hint] of table) {
    it(`${status} ${code ?? '(no code)'} -> ${expected} / ${hint}`, () => {
      const c = classifyError(status, code);
      expect(c.code).toBe(expected);
      expect(c.hint).toBe(hint);
      expect(STORAGE_ERROR_CODES).toContain(c.code);
    });
  }

  it('retryable only for throttling, provider trouble, clock skew and network', () => {
    expect(classifyError(503, 'SlowDown').retryable).toBe(true);
    expect(classifyError(500).retryable).toBe(true);
    expect(classifyError(403, 'AccessDenied').retryable).toBe(false);
    expect(classifyError({ network: 'timeout' }).retryable).toBe(true);
  });

  it('names the region from the error body or a redirect endpoint', () => {
    const a = classifyError({ status: 400, ...pick(parseErrorXml(FIXTURES.awsWrongRegion)) });
    expect(a).toMatchObject({ hint: 'wrong_region', hintParams: { region: 'eu-west-2' } });
    expect(renderHint(a.hint, a.hintParams)).toBe('Your bucket is in a different region. Set Region to `eu-west-2`.');
    const b = classifyError({ status: 301, providerCode: 'PermanentRedirect', redirectEndpoint: 'photos.s3.ap-southeast-2.amazonaws.com' });
    expect(b.hintParams.region).toBe('ap-southeast-2');
  });

  it('maps network failures', () => {
    expect(classifyError({ network: 'dns' })).toMatchObject({ code: 'network', hint: 'unreachable' });
    expect(classifyError({ network: 'timeout' })).toMatchObject({ code: 'network', hint: 'timeout' });
    expect(classifyError({ network: 'connection' })).toMatchObject({ code: 'network', hint: 'unreachable' });
  });

  it('maps a missing CORS header (browser network error) to cors', () => {
    expect(classifyError({ corsBlocked: true })).toMatchObject({ code: 'cors', hint: 'cors_blocked' });
    expect(classifyError({ status: 403, step: 'cors' })).toMatchObject({ code: 'cors', hint: 'cors_blocked' });
  });

  it('sharpens hints by connection-test step', () => {
    expect(classifyError({ status: 403, providerCode: 'AccessDenied', step: 'bucket' }).hint).toBe('bucket_access_denied');
    expect(classifyError({ status: 403, providerCode: 'AccessDenied', step: 'upload', bucketStepPassed: true }).hint).toBe('read_only_key');
    expect(classifyError({ status: 403, providerCode: 'AccessDenied', step: 'delete' }).hint).toBe('cannot_delete');
    expect(classifyError({ status: 403, step: 'public' }).hint).toBe('not_public');
    expect(classifyError({ status: 404, step: 'public' }).hint).toBe('public_url_wrong');
    expect(classifyError({ network: 'dns', step: 'public' }).hint).toBe('public_url_wrong');
    // A bad signature on upload is still a bad signature, not a read-only key.
    expect(classifyError({ status: 403, providerCode: 'SignatureDoesNotMatch', step: 'upload' }).hint).toBe('signature_mismatch');
  });

  it('adds provider knowledge (GCS key delay, Wasabi regional URL, Azure SAS expiry)', () => {
    expect(classifyError({ status: 403, providerCode: 'InvalidAccessKeyId', provider: 'gcs' }).alsoHints).toContain('gcs_key_propagation');
    expect(
      classifyError({ status: 403, providerCode: 'AccessDenied', provider: 'wasabi', step: 'upload', bucketStepPassed: true }).alsoHints,
    ).toContain('wasabi_wrong_region');
    expect(classifyError({ status: 403, providerCode: 'AuthenticationFailed', provider: 'azure', sasExpired: true }).hint).toBe('sas_expired');
  });

  it('every hint key renders plain text with no unfilled placeholders', () => {
    for (const key of Object.keys(HINTS) as (keyof typeof HINTS)[]) {
      const text = renderHint(key);
      expect(text.length).toBeGreaterThan(10);
      expect(text).not.toMatch(/\{\w+\}/);
    }
  });

  it('StorageError serialises without upstream text', () => {
    const e = new StorageError({ code: 'auth', hint: 'signature_mismatch', status: 403, providerCode: 'SignatureDoesNotMatch', op: 'put' });
    expect(e.message).toBe('storage auth during put (SignatureDoesNotMatch) [HTTP 403]');
    expect(e.toJSON()).toMatchObject({ code: 'auth', hint: 'signature_mismatch', retryable: false, status: 403 });
    expect(e.hintText).toContain('secret');
  });
});

function pick(p: ReturnType<typeof parseErrorXml>) {
  return { providerCode: p.code, region: p.region, redirectEndpoint: p.endpoint, bucket: p.bucket };
}
