import { type HintKey, renderHint } from './hints.js';
import type { ProviderId } from './types.js';

/**
 * Stable error codes. The app stores these (e.g. `last_error_code`) and switches on them, so never
 * rename one.
 */
export type StorageErrorCode =
  | 'auth' // credentials rejected or not allowed to do this
  | 'not_found' // object missing
  | 'misconfig' // wrong endpoint, region, bucket, redirect, unsupported option for this bucket
  | 'network' // DNS, connection, TLS, timeout
  | 'quota' // account full / over a hard limit
  | 'throttled' // 429 / SlowDown; retry later
  | 'unavailable' // provider 5xx
  | 'cors' // browser blocked by missing CORS headers
  | 'unsupported' // provider lacks the feature (501 NotImplemented)
  | 'invalid' // bad input: key, body, upload type or size
  | 'unknown';

export const STORAGE_ERROR_CODES: readonly StorageErrorCode[] = [
  'auth',
  'not_found',
  'misconfig',
  'network',
  'quota',
  'throttled',
  'unavailable',
  'cors',
  'unsupported',
  'invalid',
  'unknown',
];

/** Step of the seven-step connection test, used to sharpen hints. */
export type VerifyStepId = 'reach' | 'bucket' | 'upload' | 'readback' | 'public' | 'cors' | 'delete';

export interface StorageErrorInit {
  code: StorageErrorCode;
  hint: HintKey;
  hintParams?: Record<string, string>;
  /** Extra hints worth showing after the main one (e.g. GCS key propagation). */
  alsoHints?: HintKey[];
  retryable?: boolean;
  status?: number;
  /** Upstream error code such as `SignatureDoesNotMatch`. Safe to store and log. */
  providerCode?: string;
  /** Operation that failed, e.g. `put`. */
  op?: string;
}

/**
 * The only error type drivers throw. Its message is built from fixed strings plus the stable code,
 * the provider's error code and the HTTP status. Upstream bodies, URLs, headers and credentials
 * never reach it.
 */
export class StorageError extends Error {
  readonly code: StorageErrorCode;
  readonly hint: HintKey;
  readonly hintParams: Record<string, string>;
  readonly alsoHints: HintKey[];
  readonly retryable: boolean;
  readonly status?: number;
  readonly providerCode?: string;
  readonly op?: string;

  constructor(init: StorageErrorInit) {
    const parts = [`storage ${init.code}`];
    if (init.op) parts.push(`during ${init.op}`);
    if (init.providerCode) parts.push(`(${init.providerCode})`);
    if (init.status) parts.push(`[HTTP ${init.status}]`);
    super(parts.join(' '));
    this.name = 'StorageError';
    this.code = init.code;
    this.hint = init.hint;
    this.hintParams = init.hintParams ?? {};
    this.alsoHints = init.alsoHints ?? [];
    this.retryable = init.retryable ?? false;
    this.status = init.status;
    this.providerCode = init.providerCode;
    this.op = init.op;
  }

  /** Plain-language hint for the organiser. */
  get hintText(): string {
    return renderHint(this.hint, this.hintParams);
  }

  /** Safe, serialisable summary (for API responses, D1 `last_error_code`, logs). */
  toJSON(): {
    code: StorageErrorCode;
    hint: HintKey;
    hintText: string;
    retryable: boolean;
    status?: number;
    providerCode?: string;
    op?: string;
  } {
    return {
      code: this.code,
      hint: this.hint,
      hintText: this.hintText,
      retryable: this.retryable,
      status: this.status,
      providerCode: this.providerCode,
      op: this.op,
    };
  }
}

export function isStorageError(e: unknown): e is StorageError {
  return e instanceof StorageError;
}

export interface ClassifyInput {
  status?: number;
  /** S3 `<Code>`, Azure `x-ms-error-code`, or GCS XML code. */
  providerCode?: string;
  /** A fetch that never produced a response. */
  network?: 'dns' | 'timeout' | 'connection' | true;
  /** A browser request failed with no status while the same call works server-side. */
  corsBlocked?: boolean;
  step?: VerifyStepId;
  provider?: ProviderId;
  /** Region named by the provider (`<Region>` in the XML, or `x-amz-bucket-region`). */
  region?: string;
  /** Endpoint named by a PermanentRedirect body. */
  redirectEndpoint?: string;
  bucket?: string;
  /** Azure: the SAS `se=` expiry is in the past. */
  sasExpired?: boolean;
  /** Earlier verify steps that passed (used for "step 2 passed, step 3 AccessDenied"). */
  bucketStepPassed?: boolean;
}

export interface Classification {
  code: StorageErrorCode;
  hint: HintKey;
  hintParams: Record<string, string>;
  alsoHints: HintKey[];
  retryable: boolean;
}

type Base = { code: StorageErrorCode; hint: HintKey; retryable?: boolean };

/** Provider error codes (S3, R2, B2, GCS XML, Supabase, Azure) to a code and default hint. */
const PROVIDER_CODES: Record<string, Base> = {
  // Credentials
  InvalidAccessKeyId: { code: 'auth', hint: 'invalid_access_key' },
  SignatureDoesNotMatch: { code: 'auth', hint: 'signature_mismatch' },
  AccessDenied: { code: 'auth', hint: 'access_denied' },
  AllAccessDisabled: { code: 'auth', hint: 'access_denied' },
  AccountProblem: { code: 'auth', hint: 'access_denied' },
  Unauthorized: { code: 'auth', hint: 'invalid_access_key' },
  InvalidToken: { code: 'auth', hint: 'invalid_access_key' },
  ExpiredToken: { code: 'auth', hint: 'invalid_access_key' },
  TokenRefreshRequired: { code: 'auth', hint: 'invalid_access_key' },
  ExpiredRequest: { code: 'auth', hint: 'presign_expired' },
  RequestTimeTooSkewed: { code: 'auth', hint: 'clock_skew', retryable: true },
  RequestExpired: { code: 'auth', hint: 'clock_skew', retryable: true },
  InvalidSecurity: { code: 'auth', hint: 'signature_mismatch' },
  // Azure
  AuthenticationFailed: { code: 'auth', hint: 'signature_mismatch' },
  AuthorizationFailure: { code: 'auth', hint: 'access_denied' },
  AuthorizationPermissionMismatch: { code: 'auth', hint: 'access_denied' },
  AuthorizationResourceTypeMismatch: { code: 'auth', hint: 'access_denied' },
  AuthorizationProtocolMismatch: { code: 'auth', hint: 'access_denied' },
  InsufficientAccountPermissions: { code: 'auth', hint: 'access_denied' },
  AccountIsDisabled: { code: 'auth', hint: 'access_denied' },
  NoAuthenticationInformation: { code: 'auth', hint: 'invalid_access_key' },
  PublicAccessNotPermitted: { code: 'auth', hint: 'not_public' },

  // Missing things
  NoSuchKey: { code: 'not_found', hint: 'not_found' },
  BlobNotFound: { code: 'not_found', hint: 'not_found' },
  NoSuchBucket: { code: 'misconfig', hint: 'no_such_bucket' },
  ContainerNotFound: { code: 'misconfig', hint: 'no_such_bucket' },
  ResourceNotFound: { code: 'misconfig', hint: 'no_such_bucket' },
  InvalidBucketName: { code: 'misconfig', hint: 'no_such_bucket' },
  AccountNotFound: { code: 'misconfig', hint: 'unreachable' },

  // Wrong region / endpoint
  PermanentRedirect: { code: 'misconfig', hint: 'wrong_region' },
  TemporaryRedirect: { code: 'misconfig', hint: 'wrong_region' },
  AuthorizationHeaderMalformed: { code: 'misconfig', hint: 'wrong_region' },
  IllegalLocationConstraintException: { code: 'misconfig', hint: 'wrong_region' },
  InvalidRegion: { code: 'misconfig', hint: 'wrong_region' },

  // Options this bucket refuses
  AccessControlListNotSupported: { code: 'misconfig', hint: 'acl_not_supported' },
  InvalidArgument: { code: 'misconfig', hint: 'invalid_request' },
  InvalidRequest: { code: 'misconfig', hint: 'invalid_request' },
  InvalidHeaderValue: { code: 'misconfig', hint: 'invalid_request' },
  InvalidQueryParameterValue: { code: 'misconfig', hint: 'invalid_request' },
  MissingRequiredHeader: { code: 'misconfig', hint: 'invalid_request' },
  NotImplemented: { code: 'unsupported', hint: 'unsupported' },
  UnsupportedHeader: { code: 'unsupported', hint: 'unsupported' },
  FeatureVersionMismatch: { code: 'unsupported', hint: 'unsupported' },

  // Bad bodies / keys
  EntityTooLarge: { code: 'invalid', hint: 'upload_too_large' },
  RequestBodyTooLarge: { code: 'invalid', hint: 'upload_too_large' },
  EntityTooSmall: { code: 'invalid', hint: 'invalid_request' },
  BadDigest: { code: 'invalid', hint: 'invalid_request' },
  InvalidDigest: { code: 'invalid', hint: 'invalid_request' },
  KeyTooLongError: { code: 'invalid', hint: 'invalid_key' },
  MalformedXML: { code: 'invalid', hint: 'invalid_request' },

  // Limits
  QuotaExceeded: { code: 'quota', hint: 'quota_exceeded' },
  StorageQuotaExceeded: { code: 'quota', hint: 'quota_exceeded' },
  TooManyBuckets: { code: 'quota', hint: 'quota_exceeded' },
  InsufficientStorage: { code: 'quota', hint: 'quota_exceeded' },
  AccountLimitExceeded: { code: 'quota', hint: 'quota_exceeded' },
  cap_exceeded: { code: 'quota', hint: 'quota_exceeded' },
  storage_cap_exceeded: { code: 'quota', hint: 'quota_exceeded' },
  SlowDown: { code: 'throttled', hint: 'throttled', retryable: true },
  TooManyRequests: { code: 'throttled', hint: 'throttled', retryable: true },
  RequestLimitExceeded: { code: 'throttled', hint: 'throttled', retryable: true },
  ServerBusy: { code: 'throttled', hint: 'throttled', retryable: true },

  // Provider trouble
  InternalError: { code: 'unavailable', hint: 'provider_unavailable', retryable: true },
  ServiceUnavailable: { code: 'unavailable', hint: 'provider_unavailable', retryable: true },
  OperationTimedOut: { code: 'unavailable', hint: 'provider_unavailable', retryable: true },
  RequestTimeout: { code: 'unavailable', hint: 'provider_unavailable', retryable: true },
};

function fromStatus(status: number): Base {
  if (status >= 300 && status < 400) return { code: 'misconfig', hint: 'redirect' };
  if (status === 401 || status === 403) return { code: 'auth', hint: 'access_denied' };
  if (status === 404) return { code: 'not_found', hint: 'not_found' };
  if (status === 413) return { code: 'invalid', hint: 'upload_too_large' };
  if (status === 429) return { code: 'throttled', hint: 'throttled', retryable: true };
  if (status === 501) return { code: 'unsupported', hint: 'unsupported' };
  if (status === 507) return { code: 'quota', hint: 'quota_exceeded' };
  if (status >= 500) return { code: 'unavailable', hint: 'provider_unavailable', retryable: true };
  if (status >= 400) return { code: 'misconfig', hint: 'invalid_request' };
  return { code: 'unknown', hint: 'unknown' };
}

const AUTH_DENIED = new Set(['AccessDenied', 'AuthorizationFailure', 'AuthorizationPermissionMismatch']);

/** Region embedded in an AWS redirect endpoint like `bucket.s3.eu-west-2.amazonaws.com`. */
function regionFromEndpoint(endpoint: string | undefined): string | undefined {
  if (!endpoint) return undefined;
  return /(?:^|\.)s3[.-]([a-z]{2}(?:-[a-z]+)+-\d)\.amazonaws\.com/.exec(endpoint)?.[1];
}

/**
 * Maps a provider response or failure to a stable code plus a plain-language hint key.
 * `classifyError(403, 'SignatureDoesNotMatch')` or `classifyError({ status, providerCode, step, ... })`.
 */
export function classifyError(statusOrInput: number | ClassifyInput, providerCode?: string): Classification {
  const input: ClassifyInput =
    typeof statusOrInput === 'number' ? { status: statusOrInput, providerCode } : statusOrInput;
  const params: Record<string, string> = {};
  const also: HintKey[] = [];

  if (input.corsBlocked) {
    return { code: 'cors', hint: 'cors_blocked', hintParams: params, alsoHints: also, retryable: false };
  }

  if (input.network) {
    const timeout = input.network === 'timeout';
    const dns = input.network === 'dns';
    if (input.step === 'public') {
      return { code: 'network', hint: 'public_url_wrong', hintParams: params, alsoHints: also, retryable: true };
    }
    return {
      code: 'network',
      hint: timeout ? 'timeout' : dns ? 'unreachable' : 'unreachable',
      hintParams: params,
      alsoHints: also,
      retryable: true,
    };
  }

  const code = input.providerCode;
  let base: Base = (code && PROVIDER_CODES[code]) || fromStatus(input.status ?? 0);
  if (!code && input.status === undefined) base = { code: 'unknown', hint: 'unknown' };

  const region = input.region ?? regionFromEndpoint(input.redirectEndpoint);
  if (region) params.region = region;
  if (input.bucket) params.bucket = input.bucket;

  let hint = base.hint;
  // A wrong-region hint without a region to name reads badly; use the generic redirect text.
  if (hint === 'wrong_region' && !params.region) hint = 'redirect';
  if (hint === 'redirect' && params.region) hint = 'wrong_region';

  // Azure SAS past its `se=` expiry.
  if (input.sasExpired && base.code === 'auth') hint = 'sas_expired';

  // Step-specific sharpening (the failing step narrows the cause).
  const denied = (code && AUTH_DENIED.has(code)) || (!code && (input.status === 403 || input.status === 401));
  switch (input.step) {
    case 'bucket':
      if (denied) hint = 'bucket_access_denied';
      break;
    case 'upload':
      if (denied && input.bucketStepPassed !== false) hint = 'read_only_key';
      break;
    case 'delete':
      if (denied) hint = 'cannot_delete';
      break;
    case 'public':
      if (input.status === 401 || input.status === 403) hint = 'not_public';
      else if (input.status === 404 || (input.status ?? 0) >= 300) hint = 'public_url_wrong';
      break;
    case 'cors':
      return { code: 'cors', hint: 'cors_blocked', hintParams: params, alsoHints: also, retryable: false };
    default:
      break;
  }

  // Provider-specific knowledge from the report.
  if (input.provider === 'gcs' && base.code === 'auth' && input.step !== 'public') {
    also.push('gcs_key_propagation');
  }
  if (
    input.provider === 'wasabi' &&
    (input.step === 'upload' || input.step === 'delete') &&
    input.bucketStepPassed &&
    (base.code === 'auth' || base.code === 'misconfig')
  ) {
    also.push('wasabi_wrong_region');
  }

  return { code: base.code, hint, hintParams: params, alsoHints: also, retryable: base.retryable ?? false };
}

/** Builds a StorageError from a classification. */
export function errorFrom(input: ClassifyInput & { op?: string }): StorageError {
  const c = classifyError(input);
  return new StorageError({
    code: c.code,
    hint: c.hint,
    hintParams: c.hintParams,
    alsoHints: c.alsoHints,
    retryable: c.retryable,
    status: input.status,
    providerCode: input.providerCode,
    op: input.op,
  });
}

/** Classifies a thrown fetch failure (TypeError, AbortError, TimeoutError). */
export function networkKind(e: unknown): 'timeout' | 'dns' | 'connection' {
  const name = (e as { name?: string } | null)?.name;
  if (name === 'TimeoutError' || name === 'AbortError') return 'timeout';
  const text = String((e as { cause?: { code?: string } } | null)?.cause?.code ?? '');
  if (/ENOTFOUND|EAI_AGAIN/.test(text)) return 'dns';
  return 'connection';
}

export function invalidKeyError(op: string): StorageError {
  return new StorageError({ code: 'invalid', hint: 'invalid_key', op });
}
