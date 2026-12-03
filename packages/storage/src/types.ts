/**
 * Public types for @tourney/storage. Nothing here imports from the app, D1 or a Worker env:
 * drivers receive decrypted credentials and bindings as plain arguments.
 */

/** Every S3-compatible provider the presets know about. `generic` is "Other S3-compatible". */
export type S3Provider =
  | 'r2'
  | 'aws'
  | 'b2'
  | 'wasabi'
  | 'spaces'
  | 'gcs'
  | 'minio'
  | 'supabase'
  | 'hetzner'
  | 'oci'
  | 'linode'
  | 'scaleway'
  | 'generic';

/** Every provider the presets know about, S3 or not. */
export type ProviderId = S3Provider | 'azure';

export type Addressing = 'path' | 'virtual';

/** A `fetch`-compatible function. Inject it for tests; never store the global `fetch` unbound on Workers. */
export type FetchLike = (input: Request | string | URL, init?: RequestInit) => Promise<Response>;

// ---------------------------------------------------------------------------------------------
// R2 binding, typed structurally so the package needs no @cloudflare/workers-types dependency.
// A real `R2Bucket` from a Worker env is assignable to `R2BucketLike`.
// ---------------------------------------------------------------------------------------------

export interface R2HttpMetadataLike {
  contentType?: string;
  cacheControl?: string;
}

export interface R2ObjectLike {
  readonly key: string;
  readonly size: number;
  readonly etag: string;
  readonly uploaded: Date;
  readonly httpMetadata?: R2HttpMetadataLike;
}

export interface R2ObjectBodyLike extends R2ObjectLike {
  readonly body: ReadableStream;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface R2BucketLike {
  head(key: string): Promise<R2ObjectLike | null>;
  get(key: string, options?: { range?: { offset: number; length?: number } }): Promise<R2ObjectBodyLike | R2ObjectLike | null>;
  put(
    key: string,
    value: ArrayBuffer | ArrayBufferView | string | ReadableStream | null,
    options?: { httpMetadata?: R2HttpMetadataLike },
  ): Promise<R2ObjectLike | null>;
  delete(keys: string | string[]): Promise<void>;
  list(options?: {
    prefix?: string;
    cursor?: string;
    limit?: number;
    include?: ('httpMetadata' | 'customMetadata')[];
  }): Promise<{ objects: R2ObjectLike[]; truncated: boolean; cursor?: string }>;
}

// ---------------------------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------------------------

/** Credentials used only to presign URLs for the platform's own R2 bucket (the binding cannot presign). */
export interface R2PresignCredentials {
  accountId: string;
  bucketName: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** `eu` or `fedramp` for jurisdiction buckets. */
  jurisdiction?: 'eu' | 'fedramp';
}

export interface R2BindingConfig {
  kind: 'r2-binding';
  bucket: R2BucketLike;
  /** Folder every key lives under, e.g. `tourney/`. */
  keyPrefix?: string;
  /** e.g. `https://media.example.com` (custom domain). Never the rate-limited r2.dev in production. */
  publicBaseUrl?: string;
  presign?: R2PresignCredentials;
}

export interface S3Config {
  kind: 's3';
  provider: S3Provider;
  /**
   * Validated endpoint: an origin such as `https://s3.eu-west-2.amazonaws.com`, plus a base path only
   * where the provider needs one (Supabase `/storage/v1/s3`). Never contains the bucket name.
   */
  endpoint: string;
  /** SigV4 region. Always explicit: R2 `auto`, B2 the cluster id, AWS the real region, etc. */
  region: string;
  addressing: Addressing;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** Folder every key lives under, e.g. `tourney/`. Empty string or undefined = bucket root. */
  keyPrefix?: string;
  publicBaseUrl?: string;
  /** Send (and sign) `x-amz-acl: public-read` on uploads. Only DigitalOcean Spaces needs this. Default off. */
  aclPublicRead?: boolean;
  /** Per-request timeout. Default 10 s. */
  timeoutMs?: number;
  /** Retries on 5xx, 429 and network errors. Default 2 (aws4fetch's own default of 10 is too many). */
  retries?: number;
  /** `sha256` hashes buffered bodies into `x-amz-content-sha256`; `unsigned` sends UNSIGNED-PAYLOAD. Default sha256. */
  payloadSigning?: 'sha256' | 'unsigned';
  /** Largest body the driver will buffer, in bytes. Default 50 MB. */
  maxObjectBytes?: number;
}

export type AzureAuth =
  | { type: 'sas'; /** Container SAS token, with or without the leading `?`, or a full Blob SAS URL. */ sasToken: string }
  | { type: 'sharedKey'; /** Base64 storage account key. */ accountKey: string };

/** EXPERIMENTAL: not yet tested against a real Azure account. */
export interface AzureConfig {
  kind: 'azure';
  accountName: string;
  container: string;
  auth: AzureAuth;
  /** Override for sovereign clouds or tests. Default `https://<account>.blob.core.windows.net`. */
  endpoint?: string;
  keyPrefix?: string;
  publicBaseUrl?: string;
  timeoutMs?: number;
  retries?: number;
  maxObjectBytes?: number;
}

export interface MemoryConfig {
  kind: 'memory';
  keyPrefix?: string;
  publicBaseUrl?: string;
  /** Pretend presigning is supported (URLs use `memory://`); only useful for UI tests. Default false. */
  fakePresign?: boolean;
}

export type StorageConfig = R2BindingConfig | S3Config | AzureConfig | MemoryConfig;

// ---------------------------------------------------------------------------------------------
// Driver
// ---------------------------------------------------------------------------------------------

export type PutBody = ArrayBuffer | Uint8Array | ReadableStream<Uint8Array> | string;

export interface PutOptions {
  contentType: string;
  /**
   * The body's exact length in bytes. With a `ReadableStream` body it makes the put a streaming
   * one: nothing is buffered, the stream must be exactly this long (`upload_length_mismatch`
   * otherwise, and nothing is stored), and the request is sent once (a stream cannot be replayed,
   * so there are no retries; S3 signs it as `UNSIGNED-PAYLOAD`). Without it a stream is buffered
   * (capped) and sent like a byte array. For other bodies it is checked against their real length.
   */
  contentLength?: number;
  cacheControl?: string;
}

export interface ObjectMeta {
  key: string;
  size: number;
  /** Without quotes. Not comparable across providers. */
  etag?: string;
  contentType?: string;
  cacheControl?: string;
  lastModified?: Date;
}

export interface StoredObject extends ObjectMeta {
  body: ReadableStream<Uint8Array>;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface GetOptions {
  range?: { offset: number; length?: number };
}

export interface ListOptions {
  cursor?: string;
  limit?: number;
}

export interface ListResult {
  objects: ObjectMeta[];
  /** Present when more results exist. */
  cursor?: string;
}

export interface PresignGetOptions {
  /** Seconds, 1 to 604800 (7 days). */
  expiresIn: number;
  /** Signing time. Round it down (see `bucketedSignTime`) so everyone gets the same cacheable URL. */
  signAt?: Date;
}

export interface PresignPutOptions {
  expiresIn: number;
  /** Signed: the browser must send exactly this Content-Type. */
  contentType: string;
  signAt?: Date;
}

export interface PresignedPut {
  url: string;
  method: 'PUT';
  /** Headers the browser must send exactly as given (they are part of the signature). */
  headers: Record<string, string>;
  expiresAt: Date;
}

export interface DriverCapabilities {
  presignGet: boolean;
  presignPut: boolean;
  publicUrl: boolean;
  /** Server-side copy. No driver implements it yet. */
  copy: boolean;
  /** The provider accepts PutBucketCors, so the app could apply the CORS rule itself. */
  bucketCorsApi: boolean;
  rangeGet: boolean;
}

/** Result of a reachability check: any HTTP answer counts as reachable. */
export interface PingResult {
  status: number;
  /** From `x-amz-bucket-region` when a provider sends it. */
  region?: string;
}

export type StorageEvent =
  | { type: 'acl_disabled'; reason: 'AccessControlListNotSupported' }
  | { type: 'retry'; attempt: number; status?: number; op: string };

export interface StorageDriver {
  /** Stable id of the backend kind, e.g. `s3:r2`, `r2-binding`, `azure`, `memory`. */
  readonly backendId: string;
  readonly capabilities: DriverCapabilities;
  /** True for drivers that have not been tested against the real service. */
  readonly experimental?: boolean;
  put(key: string, body: PutBody, options: PutOptions): Promise<ObjectMeta>;
  get(key: string, options?: GetOptions): Promise<StoredObject | null>;
  head(key: string): Promise<ObjectMeta | null>;
  /** Idempotent: deleting a missing key succeeds. */
  delete(key: string): Promise<void>;
  /** Lists keys starting with `prefix` (relative to the driver's key prefix). */
  list(prefix: string, options?: ListOptions): Promise<ListResult>;
  presignGet?(key: string, options: PresignGetOptions): Promise<string>;
  presignPut?(key: string, options: PresignPutOptions): Promise<PresignedPut>;
  /** Pure, no I/O. Null when the backend has no public base URL. */
  publicUrl?(key: string): string | null;
  /** Signed HEAD on the bucket. Resolves with the HTTP status; rejects only on network errors. */
  ping?(): Promise<PingResult>;
}

export interface DriverDeps {
  fetch?: FetchLike;
  now?: () => Date;
  /** Backoff sleep between retries; inject a no-op in tests. */
  sleep?: (ms: number) => Promise<void>;
  /** Observability hook (ACL auto-disable, retries). Never receives secrets. */
  onEvent?: (event: StorageEvent) => void;
  /**
   * TESTS ONLY: allow `http:` endpoints (local fakes, Miniflare). Production endpoints must pass
   * `validateEndpoint`, which requires https.
   */
  allowInsecureHttp?: boolean;
}

export type Result<T, E> = { ok: true; value: T } | { ok: false; error: E };
