# @tourney/storage

Object storage for Tourney tenants, as a standalone package. A tournament can keep its files in the
platform's Cloudflare R2 bucket or in a bucket it brings itself: R2, Amazon S3, Backblaze B2,
Wasabi, DigitalOcean Spaces, Supabase, Hetzner, MinIO, any other S3-compatible service, and
(experimentally) Google Cloud Storage, Oracle, Akamai/Linode, Scaleway and Azure Blob.

The package imports nothing from the app (`src/`, `worker/`), D1 or a Worker env. Drivers receive
decrypted credentials and bindings as plain arguments, so everything here is testable on its own.
The only runtime dependency is [`aws4fetch`](https://github.com/mhart/aws4fetch) 1.0.20 (a SigV4
signer of about 2.5 kB).

The design follows the research report `reports/Tenant bring your own storage.md`.

```
packages/storage
├── src/
│   ├── index.ts            public API
│   ├── types.ts            StorageConfig, StorageDriver, R2BucketLike, …
│   ├── create.ts           createDriver()
│   ├── drivers/            s3.ts, r2-binding.ts, memory.ts, azure.ts (experimental)
│   ├── errors.ts, hints.ts StorageError, classifyError(), plain-language hints
│   ├── endpoint.ts, ip.ts  validateEndpoint() SSRF guard, optional DNS-over-HTTPS check
│   ├── verify.ts           verifyConnection(): the seven-step connection test
│   ├── presets.ts          providerPreset(), buildStorageConfig(), policy and CORS snippets
│   ├── upload.ts           magic-byte sniffing, size and type allowlist, server-side keys
│   ├── migrate.ts          planMigration(), copyBatch()
│   └── secrets.ts          @tourney/storage/secrets: AES-256-GCM sealing, keyring, masking, redaction
└── test/                   vitest: unit tests, a shared driver contract, fakes, Miniflare
```

## Running the tests

```sh
cd packages/storage
npm install        # installs into packages/storage/node_modules (gitignored)
npm test           # every suite, offline, about 5 s
npm run typecheck  # src + tests, and src alone with no Node types
```

- `npm test` never touches the network. `test/setup.ts` replaces the global `fetch` with one that
  only reaches loopback, so a test can't call a real provider by accident.
- Miniflare and the fake S3 HTTP server bind `127.0.0.1` on a port in **4880–4889**. Each port is
  checked with `lsof` and a trial bind first (`test/ports.ts`). Both are stopped after their file.
  Test files run one after another.
- Optional Docker S3 server (RustFS): `STORAGE_DOCKER=1 npm test`. It is skipped unless the Docker
  daemon answers. Override the image with `STORAGE_DOCKER_IMAGE`.
- Optional live provider run (for a nightly matrix): set `STORAGE_LIVE=1` and
  `STORAGE_LIVE_CONFIG='{"provider":"r2","accountId":"…","bucket":"…","accessKeyId":"…","secretAccessKey":"…"}'`,
  and optionally `STORAGE_LIVE_CORS_ORIGIN`. It runs the full contract plus `verifyConnection`
  against a throwaway bucket. It is skipped by default.

| Suite | File | What it covers |
|---|---|---|
| SigV4 vectors | `sigv4.test.ts` | AWS SigV4 suite (`AKIDEXAMPLE`, 20150830) and the S3 docs examples (`AKIAIOSFODNN7EXAMPLE`, 20130524), through aws4fetch with a fixed clock, including the driver's own presigned GET |
| Presigning | `presign.test.ts` | Expiry ≤ 7 days, signed Content-Type, Spaces' signed ACL, time-bucketed URLs, expiry and Content-Type enforcement |
| Request shape | `s3-request-shape.test.ts` | One case per provider: region in the credential scope, path vs virtual host, no checksum, MD5 or ACL headers, `redirect: 'manual'`, timeouts, retries, ACL auto-off, no secrets in errors or serialisation |
| SSRF | `endpoint.test.ts` | About 150 cases: IPv4 and IPv6 in every encoding, mapped addresses, local names, wildcard DNS, own hosts, ports, userinfo, paths, provider allowlist, DoH answers |
| Errors | `classify.test.ts` | Provider error bodies to codes and hints, step-specific hints, every hint renders |
| Secrets | `secrets.test.ts` | Round-trip, tampering, wrong tenant, credential or field (AAD), wrong KEK, rotation, masking, redaction |
| Uploads | `upload.test.ts` | Magic bytes for JPEG, PNG, GIF, WebP and AVIF; rejects SVG, HEIC and HTML; size and type policy |
| Migration | `migrate.test.ts` | Batching, verify by ETag or SHA-256, idempotent re-runs, failure reporting, concurrency cap, never deletes the source |
| Presets | `presets.test.ts` | Every provider has fields, hints, numbered steps, badges and tiers; config building; snippets |
| Connection test | `verify.test.ts` | The seven steps against memory and fake S3: wrong secret, wrong region, read-only key, no delete, public and private, CORS, timeouts, cleanup |
| Contract | `contract-*.test.ts` | `describeDriverContract` run against memory, fake S3 (path, virtual, Supabase base path, real HTTP), R2 binding through Miniflare, the S3 driver against Miniflare's local R2 S3 endpoint, and Azure (fake, SAS and Shared Key) |

## API

### Drivers

```ts
import { createDriver } from '@tourney/storage';

const driver = createDriver(
  {
    kind: 's3',
    provider: 'b2',
    endpoint: 'https://s3.us-west-004.backblazeb2.com', // validated origin, never the bucket
    region: 'us-west-004',                              // always explicit
    addressing: 'path',
    bucket: 'tourney-photos',
    keyPrefix: 'tourney/',
    accessKeyId,
    secretAccessKey,
    publicBaseUrl: 'https://photos.example.com',         // optional
  },
  { fetch, now }, // both optional; inject them in tests
);
```

`StorageConfig` is a discriminated union:

| `kind` | For | Notes |
|---|---|---|
| `r2-binding` | Platform R2 through the Worker binding | `bucket` is any object shaped like `R2Bucket` (`R2BucketLike`). Optional `presign` credentials, because the binding cannot presign. |
| `s3` | Every S3-compatible provider | `provider`, `endpoint`, `region`, `addressing`, `bucket`, keys, `keyPrefix?`, `publicBaseUrl?`, `aclPublicRead?` (Spaces only), `timeoutMs?` (10 s), `retries?` (2), `payloadSigning?` (`sha256`). |
| `azure` | Azure Blob (**experimental**) | `accountName`, `container`, `auth: { type: 'sas', sasToken } \| { type: 'sharedKey', accountKey }`. |
| `memory` | Tests and app fakes | Fault injection with `failNext()`; `publicFetch()` serves its public URLs. |

`StorageDriver`:

```ts
put(key, body, { contentType, cacheControl? }): Promise<ObjectMeta>
get(key, { range? }?): Promise<StoredObject | null>   // null when missing
head(key): Promise<ObjectMeta | null>
delete(key): Promise<void>                            // idempotent
list(prefix, { cursor?, limit? }?): Promise<{ objects, cursor? }>
presignGet?(key, { expiresIn, signAt? }): Promise<string>
presignPut?(key, { expiresIn, contentType, signAt? }): Promise<{ url, method, headers, expiresAt }>
publicUrl?(key): string | null                        // pure, no I/O
ping?(): Promise<{ status, region? }>                 // signed HEAD on the bucket
readonly backendId: string                            // 's3:b2', 'r2-binding', 'azure', 'memory'
readonly capabilities: { presignGet, presignPut, publicUrl, copy, bucketCorsApi, rangeGet }
```

Keys are relative to `keyPrefix`. They may contain `+`, `%` and unicode. They may not contain
whitespace, control characters or backslashes, start with `/`, or have `.`/`..` segments. A bad key
throws `invalid` before any I/O.

`put` streams when the body is a `ReadableStream` and `contentLength` says how long it is: nothing
is buffered, the stream must be exactly that long (`upload_length_mismatch` otherwise, and nothing
is stored), and the request is sent once (a stream cannot be replayed, so there are no retries).
S3 signs a streamed body as `UNSIGNED-PAYLOAD`; Azure signs the declared length. The one
exception is an S3 bucket with `aclPublicRead` (Spaces), which buffers so it can resend without the
ACL. Any other body (bytes, a string, or a stream without `contentLength`) is buffered (50 MB cap
by default), because R2 and S3 PUTs need a known length. On Workers the streaming path is native
`FixedLengthStream` pipes, so the bytes never enter the isolate: see `peekStream` / `exactLength`
in `src/stream.ts`.

`presignPut` returns the headers the browser must send. They are signed, so the Content-Type has to
match. `bucketedSignTime(now, 3600)` rounds the signing time down so that every viewer in the same
hour gets an identical, cacheable presigned GET. Use an expiry of at least one window plus the
lifetime you want.

The S3 driver applies every quirk from the report:

- It always passes `service: 's3'` and the tenant's region (aws4fetch guesses only AWS, R2 and B2).
- It uses `allHeaders: true`, so Content-Type, Cache-Control and Range are signed.
- It never sends checksum headers or `Content-MD5`. It sends `x-amz-acl` only when `aclPublicRead`
  is set (Spaces), and signs it.
- If a bucket answers `AccessControlListNotSupported`, the driver retries once without the ACL,
  switches the flag off and emits `onEvent({ type: 'acl_disabled' })` so the app can save that.
- Each attempt builds and signs its request from scratch. It has its own retry loop: 2 retries on
  5xx, 429 and network errors. It never uses `AwsClient.fetch`, which defaults to 10 retries and the
  global fetch.
- It sets `redirect: 'manual'` (a 3xx is a `misconfig` error), applies `AbortSignal.timeout` to
  every call, caps response bodies at 64 KB for errors and 4 MB for lists, and uses ListObjectsV2,
  never ListBuckets.

### Errors

Drivers throw only `StorageError`. It has a stable `code`, a `hint` key, `hintParams`, `alsoHints`,
`retryable`, `status` and `providerCode`. Its message is built from fixed strings. Upstream bodies,
URLs, headers and credentials never reach it, and `JSON.stringify(driver)` and `util.inspect` hide
credentials too.

| Code | Meaning |
|---|---|
| `auth` | Credentials rejected, or the key may not do this |
| `not_found` | Object missing |
| `misconfig` | Wrong endpoint, region or bucket, a redirect, or an option the bucket refuses |
| `network` | DNS, connection or timeout |
| `quota` | Account full or over a hard limit |
| `throttled` | 429 or SlowDown (retryable) |
| `unavailable` | Provider 5xx (retryable) |
| `cors` | The browser was blocked by missing CORS headers |
| `unsupported` | The provider lacks the feature (501) |
| `invalid` | Bad key, body or upload |
| `unknown` | Anything else |

`classifyError(status, providerCode)` or `classifyError({ status, providerCode, network, corsBlocked, step, provider, region, … })`
maps S3, R2, B2, GCS, Supabase and Azure error codes, HTTP statuses, network failures and missing
CORS headers to a code and a hint. `renderHint(key, params)` and `HINTS` give the organiser-facing
text from the report's error-to-hint table, for example "The key is read-only. Give it Read & Write
permission."

### `validateEndpoint(url, policy)`: the SSRF guard

```ts
validateEndpoint(input, {
  provider: 'b2',                      // applies the provider's hostname allowlist, ports and paths
  bucket: 'photos',                    // catches the bucket pasted into the endpoint
  blockedHosts: ['tourney.example.org'], // the app's own hosts (and their subdomains)
  allowedPorts: [],                    // besides 443; MinIO's preset adds 8443 and 9000
  purpose: 'endpoint' | 'publicBaseUrl',
}) // => { ok: true, value: 'https://s3.us-west-004.backblazeb2.com' } | { ok: false, error: StorageError }
```

The guard accepts https only, with no userinfo and no `@` anywhere. It rejects IP literals in every
encoding: decimal, octal, hex, integer, short forms, full-width digits, and bracketed or mapped
IPv6. It also rejects single-label hosts, `localhost`, `.local`, `.internal`, `.home.arpa`, `.lan`
and the other reserved suffixes, wildcard-DNS services (`nip.io`, `sslip.io`, …), `workers.dev`
and the app's own hosts. Endpoints may not carry a path, except Supabase's `/storage/v1/s3`. The
guard returns the normalised origin. `validateEndpointWithDns()` and `checkResolvedAddresses()`
add an optional DNS-over-HTTPS lookup with an injected fetch, and reject any A or AAAA answer in
the OWASP private and reserved ranges, with IPv4-mapped addresses canonicalised.

### `verifyConnection(driver, options)`: the seven-step test

| # | Row label | Operation | Blocks saving? |
|---|---|---|---|
| 1 | Can reach your storage | Signed HEAD on the bucket, 8 s timeout. A 3xx fails. | Yes |
| 2 | Can see your bucket | ListObjectsV2 with `max-keys=1` under the prefix | Yes |
| 3 | Can upload | PUT `<prefix>.tourney-check-<random>.txt` | Yes |
| 4 | Can read back | GET it and compare the bytes | Yes |
| 5 | Photos are public | Anonymous GET of `publicUrl(key)` | No: falls back to private links |
| 6 | This website is allowed (CORS) | Preflight against a presigned PUT, only when `corsOrigin` is set | No |
| 7 | Can delete | DELETE, then HEAD to confirm. It also runs after a failed read-back. | No, but warns |

```ts
const report = await verifyConnection(driver, {
  provider: 'b2',
  corsOrigin: 'https://tourney.example.org', // only if browser uploads are on
  fetch,                                     // for the anonymous probes
});
report.canSave;   // steps 1–4 passed
report.mode;      // 'public' if step 5 passed, else 'private'
report.steps;     // [{ n, id, label, status: pass|fail|warn|skip, error?: { code, hint, hintText, alsoHints } }]
report.cleanedUp; // the probe object is gone
```

Every failure goes through `classifyError` with the step attached. For example, `AccessDenied` on
step 3 after step 2 passed becomes "The key is read-only". GCS auth failures add the "new keys take
a minute" hint, and Wasabi upload failures add the regional-endpoint hint.

### Provider presets

`providerPreset(id)` and `listProviderPresets()` return plain, JSON-serialisable objects that the
wizard renders. Each one has:

- the name, tier, summary, docs link and warning badges;
- fields (label, placeholder, plain-language hint, `secret`, `advanced`, select options or suggestions);
- the endpoint template and region rule (fixed, a field, or parsed from the endpoint);
- the addressing style and the default ACL setting;
- the public-URL template;
- numbered setup steps, with `unverified: true` where the report marks a step † or [unverified];
- what the organiser pastes back;
- the least-privilege policy, the CORS snippet and its format;
- notes, and the list of unverified claims.

`buildStorageConfig(id, input, { blockedHosts })` turns the form answers into a validated
`StorageConfig`. It derives the R2, Wasabi, GCS and Supabase endpoints, reads B2's region from its
endpoint, strips whitespace from pasted keys and runs `validateEndpoint` on the endpoint and the
public URL. `renderPolicy()`, `renderPublicPolicy()` and `renderCorsSnippet(id, appOrigin)` fill in
the bucket, the folder and the app origin. `PROVIDER_PICKER_HINT` and `FIELD_HINTS` hold the
report's shared hint text.

### Support tiers

| Tier | Providers | Why |
|---|---|---|
| **Launch** | Cloudflare R2, Backblaze B2, Amazon S3, DigitalOcean Spaces, Wasabi (private mode) | Verified quirks and bucket-scoped keys |
| **Second** | Supabase (warning badge), MinIO, Other S3-compatible (advanced, owner-only, stricter rate limits), Hetzner | Work, but with weaker key scoping or a technical setup |
| **Experimental** | Google Cloud Storage, Azure Blob, Oracle OCI, Akamai/Linode, Scaleway | Gated until a nightly live test passes. GCS has an unresolved aws4fetch report; Azure is a separate adapter; OCI, Linode and Scaleway come from prior knowledge only. |

Experimental drivers report `driver.experimental === true`.

### Secrets: `@tourney/storage/secrets`

```ts
import { keyringFromEnv, sealCredential, openCredential, serializeSealed, parseSealed,
         resealIfStale, maskSecret, redactUrl, scrubText, generateKek } from '@tourney/storage/secrets';

const keyring = await keyringFromEnv(env);   // CRED_KEK_V1, CRED_KEK_V2, …; the newest is current
const sealed = await sealCredential(keyring, secret, { tenantId, credentialId, field: 'secretAccessKey' });
db.secret = serializeSealed(sealed);         // 'v1.<keyVersion>.<iv>.<ct>'
const plain = await openCredential(keyring, parseSealed(db.secret), { tenantId, credentialId, field: 'secretAccessKey' });
```

- Sealing uses AES-256-GCM through WebCrypto, with a fresh 12-byte IV for each seal.
- The AAD is `tenantId|credentialId|field|keyVersion`. Copying a ciphertext to another tenant's row,
  or swapping the key-ID and secret fields, fails to decrypt.
- For rotation, add `CRED_KEK_V2`. New writes use V2, old rows open with their own version, and
  `resealIfStale` re-encrypts them lazily or in a cron batch. Delete V1 once no row uses it.
- Imported keys are cached per isolate.
- `SecretError` messages are fixed strings. They never contain plaintext, keys, ciphertext or
  context values.
- `maskSecret('AKIAIOSFODNN7EXAMPLE')` returns `••••••••MPLE`. `redactUrl()` strips
  `X-Amz-Signature`, `X-Amz-Credential`, `X-Amz-Security-Token` and SAS `sig`. `scrubText()`
  removes Authorization headers, signatures, AWS key IDs and any secrets you pass it.

### Uploads

```ts
const v = validateUpload(bytes, request.headers.get('content-type')); // maxBytes default: DEFAULT_MAX_UPLOAD_BYTES (1 MB)
if (!v.ok) return error(v.error.hintText);
const key = makeObjectKey(tenantId, v.value.extension); // t/<tenant>/<uuid>.<ext>, never from the client
await driver.put(key, bytes, { contentType: v.value.contentType, cacheControl: 'public, max-age=31536000, immutable' });
```

Streamed (what the Tourney Worker does: the body is never held in memory):

```ts
const size = Number(request.headers.get('content-length')); // refuse a missing or oversized one first
const peeked = await peekStream(request.body!, SNIFF_BYTES); // reads only the first chunk
const v = validateUploadHead(peeked.head, size, request.headers.get('content-type'));
if (!v.ok) { await peeked.cancel(); return error(v.error.hintText); }
const body = peeked.resume(size); // head + the rest, exactly `size` bytes
await driver.put(key, body.stream, { contentType: v.value.contentType, contentLength: size });
```

`sniffImageType` recognises JPEG, PNG, GIF, WebP and AVIF from magic bytes. SVG, HEIC, HTML and
anything else is refused, and a declared type that disagrees with the bytes is refused too.
`safeImageHeaders(type)` gives the headers for Worker-proxied serving: `nosniff`, a
`default-src 'none'` CSP and an immutable cache.

### Migration

```ts
const plan = planMigration(rows.map((r) => ({ key: r.key, size: r.size })), { batchSize: 20, done });
const { results, remaining } = await copyBatch(src, dst, plan.batches[0]);
// results: [{ key, status: 'copied' | 'already_present' | 'missing_source' | 'verify_failed' | 'error', verifiedBy, errorCode }]
```

`copyBatch` copies each object and then checks the destination size with a HEAD. It verifies by
ETag when both sides report the same plain MD5 ETag, and otherwise reads the copy back and compares
SHA-256. It runs at most 6 copies at a time (Workers' connection limit) and **never calls
`src.delete`**. About 20 objects per batch fits the Free plan's 50 external subrequests.

## How the app integrates (later work package)

The app adds a thin `storage-service` adapter. It owns D1, tenant resolution and URL resolution,
and calls this package with plain values. To consume the package, add `aws4fetch@1.0.20` to the
Worker's dependencies and import `@tourney/storage` (source TypeScript, bundled by wrangler). The
package needs no `nodejs_compat`.

### D1 tables

```sql
CREATE TABLE storage_backends (
  id TEXT PRIMARY KEY,                 -- referenced by media_objects.backend_id
  tenant_id TEXT NOT NULL,
  provider TEXT NOT NULL,              -- ProviderId
  endpoint TEXT NOT NULL,              -- validated origin (+ Supabase base path)
  region TEXT NOT NULL,
  bucket TEXT NOT NULL,
  key_prefix TEXT NOT NULL DEFAULT '',
  addressing TEXT NOT NULL,            -- 'path' | 'virtual'
  acl_public_read INTEGER NOT NULL DEFAULT 0,
  public_base_url TEXT,
  access_key_id_sealed TEXT NOT NULL,  -- serializeSealed(), field 'accessKeyId'
  secret_sealed TEXT NOT NULL,         -- field 'secretAccessKey' (or 'sasToken')
  key_id_hint TEXT NOT NULL,           -- maskSecret(accessKeyId): the only thing GET returns
  key_version INTEGER NOT NULL,
  status TEXT NOT NULL,                -- unverified | active | degraded | failed | disabled
  mode TEXT NOT NULL DEFAULT 'private',-- 'public' when the step-5 probe passed
  capabilities TEXT NOT NULL,          -- JSON of driver.capabilities
  last_verified_at INTEGER,
  last_error_code TEXT,                -- StorageErrorCode
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  cache_gen INTEGER NOT NULL DEFAULT 0,-- bump on credential change; part of proxy cache keys
  sas_expires_at INTEGER,              -- Azure reminders
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);

CREATE TABLE media_objects (
  object_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  backend_id TEXT NOT NULL,            -- 'platform' or storage_backends.id
  key TEXT NOT NULL,                   -- t/<tenant>/<uuid>.<ext>; never a URL
  size INTEGER NOT NULL, content_type TEXT NOT NULL, etag TEXT,
  status TEXT NOT NULL,                -- pending | active | migrating | deleted
  created_at INTEGER NOT NULL
);

CREATE TABLE storage_audit (           -- insert-only
  id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, actor_id TEXT NOT NULL,
  action TEXT NOT NULL,                -- connect | update | test | disable | migrate | fallback
  provider TEXT, endpoint_host TEXT, key_id_hint TEXT,
  result TEXT NOT NULL,                -- ok | StorageErrorCode
  created_at INTEGER NOT NULL          -- never the secret
);

CREATE TABLE migration_jobs (
  id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, from_backend TEXT NOT NULL, to_backend TEXT NOT NULL,
  cursor TEXT, copied INTEGER NOT NULL DEFAULT 0, failed INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL, updated_at INTEGER NOT NULL
);
```

Store **backend id + key**, never a URL. Migration and fallback then only change which backend a
row points to.

### Connect flow (owner-only wizard)

1. Show `listProviderPresets()`. When the organiser picks one, render its fields, hints, steps,
   badges, `renderPolicy()` and (only if browser uploads are on) `renderCorsSnippet()`.
2. On save, `buildStorageConfig(provider, input, { blockedHosts: [app hosts] })`. For "Other
   S3-compatible" and MinIO, optionally also run `validateEndpointWithDns`.
3. `verifyConnection(createDriver(config), { provider })`. Save only when `canSave` is true. Store
   `mode`, `capabilities` and the status.
4. Seal the keys with `@tourney/storage/secrets` and write `storage_backends` and `storage_audit`.
   Require a recent sign-in, email all owners, and rate-limit both test and save per tenant.
5. Start a background migration from `platform` with `planMigration` and `copyBatch` from a Cron
   Trigger. Flip each row's `backend_id` after a verified copy. Delete the platform copies after a
   grace period. **Never delete anything in a tenant's own bucket without explicit consent.**

`GET /storage` returns the provider, endpoint host, bucket, region, `key_id_hint`, status and
`last_verified_at`. Secrets are write-only: an update without a secret keeps the existing one.

### Uploads: Worker proxy by default

The browser posts the file to the Worker. The Worker runs `validateUploadHead` on the first bytes
and `makeObjectKey`, then streams the body with `driver.put` (`contentLength`), and the D1 row becomes `active` only after the put succeeds. This needs no
bucket CORS, works on Supabase, and checks the bytes before anything is stored. Presigned browser
PUTs are an opt-in capability, offered only after the CORS probe (step 6) passes. They need a
finalize call that HEADs the object, checks the size and magic bytes, and deletes anything bad.
The tenant id always comes from the session. The client never supplies a bucket, key or URL.

### Serving modes, resolved at render time

| Mode | When | URL |
|---|---|---|
| Direct public | `mode = 'public'` | `driver.publicUrl(key)`: no Worker request |
| Presigned GET | Private bucket | `driver.presignGet(key, { expiresIn: 3 * 3600, signAt: bucketedSignTime(now) })` |
| Worker proxy | During migration, or the backend can do neither | `/media/{object_id}`, served with `safeImageHeaders` and cached by tenant + object id + `cache_gen` |

Images are not proxied by default: every proxied image costs one of the account's 100,000 Worker
requests per day.

### Failure handling: fail closed

- When a tenant bucket fails, uploads are refused with a banner. They are **not** silently written
  to platform R2.
- A tenant can opt in to "keep accepting uploads in platform storage while mine is down". Those
  rows get `backend_id = 'platform'`, count against a per-tenant byte quota, and are queued to copy
  back once the connection test passes again.
- Status machine:
  - an `auth` error on a previously good operation moves the backend to `failed`;
  - three consecutive `unavailable` or `network` errors move it to `degraded`;
  - `failed` sends one email to the owners, shows a banner, disables uploads and shows placeholder
    images while the D1 rows stay intact;
  - a cron job re-tests failed backends hourly, then daily.
- Log only `StorageError.toJSON()`, and pass URLs through `redactUrl` first.

## What is verified and what is not

**Verified here, offline:**

- SigV4 output matches the published AWS vectors.
- The S3 driver passes the contract against a strict SigV4-verifying fake (path-style,
  virtual-hosted, a base path, and over real HTTP) and against Miniflare's local R2 S3 endpoint,
  which verifies signatures independently.
- The R2 binding driver passes the contract through Miniflare.

**Not verified:**

- No real provider was called. Every claim the report marks unverified is still unverified, and the
  presets list them in `unverified`. Examples: dashboard labels for AWS, B2, GCS, Supabase, Spaces
  and Wasabi; the endpoint and public URL formats for AWS, Spaces and Supabase; Spaces' SigV4
  region; MinIO `mc` syntax; every step for OCI, Linode, Scaleway and Hetzner.
- The Azure driver follows Microsoft's REST documentation and passes the contract against the
  in-package fake. The fake reuses the driver's own string-to-sign, so Shared Key and blob SAS
  signing are checked for consistency, not against Azure. It stays experimental.
- GCS stays experimental until a live run settles the aws4fetch report.
- The Docker RustFS target is written but has not been run: Docker was not available when it was
  written.
- The classifier fixtures follow each provider's documented error format; they were not recorded
  from live traffic.
