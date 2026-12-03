# Bring your own storage (BYO)

A tournament owner can keep the tournament's photos and logos in **their own bucket** instead of
the platform's R2 bucket (`tourney-media`). The platform's R2 stays the default: nothing changes
for a tournament that never connects a bucket.

Code: [`packages/storage`](../../packages/storage/README.md) (the provider-neutral module: drivers,
SSRF guard, connection test, sealing) and `worker/storage/*`, `worker/routes/storage.ts`,
`worker/routes/media.ts` (the app side). UI: **Admin → Storage** (`/t/<slug>/admin/storage`).
Schema: migration `0007_byo_storage.sql` ([MIGRATION.md](./MIGRATION.md)). Research behind the
design: `reports/Tenant bring your own storage.md` (not in the repo).

## Quick facts

| | |
|---|---|
| Who can connect | The tournament **owner** (and a platform admin, who counts as owner everywhere). Co-admins see a read-only, masked view. Captains see nothing. |
| What is stored there | Player photos, team logos, tournament logo and banner. JPEG, PNG or WebP, up to 1 MB each (checked by magic bytes, no SVG; the browser resizes photos to 1600 px and logos to 1024 px first). |
| What the platform needs | A **`CRED_KEK_V1`** Worker secret ([DEPLOY.md](./DEPLOY.md) step R5). Without it, saving a bucket answers 503 `storage_unavailable` and everyone keeps using R2. |
| Setup effort for the organiser | Create a bucket, create a bucket-scoped key, paste the values, press **Test connection**, then **Use this bucket**. No CORS is needed (uploads go through the Worker). |
| Cost to the platform | One Worker request per upload. Reads go straight to the bucket where the provider allows it (see "Serving modes"). |

## What organisers can connect

Providers come from `packages/storage/src/presets.ts`. The tier is what the Storage page shows.

| Tier (label in the UI) | Providers | Notes |
|---|---|---|
| **Launch** ("Recommended") | Cloudflare R2, Backblaze B2, Amazon S3, DigitalOcean Spaces, Wasabi | Bucket-scoped keys are possible. Wasabi works in private mode; public links need a support ticket on accounts created after 13 March 2023. B2 needs a verified email and a payment method for the first public bucket. R2's `r2.dev` URL is for testing only: use a custom domain for real use. |
| **Second** ("Supported") | Supabase Storage, Hetzner Object Storage, MinIO, Other S3-compatible | Work, but with weaker key scoping or a technical setup. **Supabase** S3 keys cover every bucket in the project and bypass row-level security (the UI shows a warning badge: use a dedicated project). MinIO needs a public DNS name over HTTPS (Workers cannot fetch IP addresses). "Other" gets the stricter test rate limit. |
| **Experimental** (collapsed in the UI) | Google Cloud Storage, Azure Blob, Oracle OCI, Akamai/Linode, Scaleway | Selectable but marked "not yet tested with a real account". GCS has an unresolved `aws4fetch` report; Azure is a separate adapter (SAS token, expires: set a reminder); OCI, Linode and Scaleway come from prior knowledge only. |

**Not verified:** no real provider has been called yet. Everything was tested offline against
SigV4 test vectors, a strict fake S3 server and Miniflare's R2 (see
[`packages/storage/README.md`](../../packages/storage/README.md) "What is verified"). Dashboard
labels in the setup steps are unchecked against live 2026 dashboards (steps marked unverified in
the presets). Treat the first real connection per provider as a test, and prefer the Launch tier.

## The organiser's flow

1. **Choose a provider.** The page shows the setup steps for it, with a copy button for the
   least-privilege policy (Put, Get, Delete on the folder, List for the test) and, only if you
   ever turn on browser uploads, a CORS snippet.
2. **Connect your own bucket.** Filling the form and pressing **Test connection** first saves it
   (`PUT /api/tournaments/:id/storage`: validates the endpoint, seals the keys, stores a row with
   status `unverified`). Secrets are write-only: editing other fields without pasting
   them keeps the saved ones.
3. **Test connection.** `POST .../storage/verify` runs the seven steps:

   | # | Step | Blocks switching on? |
   |---|---|---|
   | 1 | Can reach your storage (signed HEAD on the bucket, 8 s) | Yes |
   | 2 | Can see your bucket (List, max 1 key) | Yes |
   | 3 | Can upload (a `.tourney-check-<random>.txt` probe) | Yes |
   | 4 | Can read back (bytes compared) | Yes |
   | 5 | Photos are public (anonymous GET) | No: falls back to private links |
   | 6 | This website is allowed (CORS) | No (only checked when browser uploads are on) |
   | 7 | Can delete (and the probe is removed) | No, but warns |

   Each failing step shows a plain-language hint (`InvalidAccessKeyId`, `SignatureDoesNotMatch`,
   wrong region, read-only key, ...). Limits: 10 tests per tournament per hour (5 for "Other
   S3-compatible"), 20 saves per hour.
4. **Use this bucket.** `POST .../storage/activate` needs a passing test. A bucket that is not
   public needs the owner to tick **Use private links (save anyway)**. New uploads then go to the
   bucket.
5. **Copy existing photos to my bucket** (optional, **Start copying**). `POST .../storage/migrate`
   copies up to 20 files per call (the Free plan allows 50 external subrequests); the page calls
   it until `remaining` is 0. It is
   resumable and verifies each copy (ETag, else a SHA-256 read-back). **It never deletes the
   source**: the old copies stay in platform R2 (or in the old bucket).
6. **Disconnect** (`DELETE .../storage`) goes back to Tourney storage. Files already in the
   bucket keep showing from it until copied back with **Copy photos back to Tourney storage** (same
   endpoint, other direction; refused with 403 `quota_media` if it would pass the 100 MB cap).
   Nothing is ever deleted from the organiser's bucket.

Changing to a different bucket retires the old row (its sealed keys are kept while any file still
lives there, and deleted once no file does).

## Security model

| Layer | What it does |
|---|---|
| **Sealed credentials** | Keys are encrypted with AES-256-GCM (WebCrypto) under a key-encryption key held as a Worker secret (`CRED_KEK_V<n>`). The associated data is `tenant | credential id | field | key version`, so a ciphertext copied to another tournament's row, or swapped between the key-ID and secret fields, fails to open. Keys are opened per request and never logged or returned. |
| **Write-only secrets** | `GET /storage` returns the provider, endpoint host, bucket, status, last test and the **masked** key ID (`••••••••MPLE`). Secrets and sealed values never leave the Worker. |
| **Owner-only access** | Save, test, activate, migrate, disconnect and the fallback setting need the owner role (`requireTournamentRole(..., 'owner')`). Co-admins can read the masked view. A platform admin resolves to owner everywhere, so they can too; every change is recorded with the actor. |
| **SSRF guard** | `validateEndpoint` accepts `https` only, no userinfo, port 443 (plus 8443 and 9000 for MinIO), no path (except Supabase's `/storage/v1/s3`). It rejects IP literals in any encoding, single-label and local names (`localhost`, `.local`, `.internal`, `.lan`, ...), wildcard-DNS services, `workers.dev`, and **the app's own hosts** (the request host, `BETTER_AUTH_URL`, `MEDIA_PUBLIC_BASE`). Known providers are matched against hostname allowlists. Every outbound call uses `redirect: 'manual'` (a 3xx is an error), a timeout and capped response bodies. The optional DNS-over-HTTPS check (`validateEndpointWithDns`) exists in the package but the Worker **does not call it** (the save route uses `validateEndpoint` only), so a public hostname that resolves to a private address is not caught. DNS rebinding is a residual risk (Workers cannot pin a connection to a validated IP). |
| **No client-chosen targets** | The Worker builds each request from the stored endpoint and bucket plus a server-made key `<bucket>/<tournament_id>/<time>-<random>.<ext>`. The client never sends a URL, bucket or key. The tournament id comes from the authorisation check, not the body. |
| **Upload checks** | Content type must be JPEG, PNG or WebP and agree with the magic bytes; at most 1 MB, declared up front in `Content-Length`; the body is streamed to the bucket (one attempt, `UNSIGNED-PAYLOAD`), a body that ends early or runs long stores nothing; the row becomes `active` only after the put succeeded. |
| **Safe serving** | Proxied responses carry `nosniff`, a `default-src 'none'` CSP and an immutable cache header. Redirects send `Referrer-Policy: no-referrer`. |
| **Audit** | Every change writes an insert-only `storage_audit` row in the same D1 batch (`save`, `test`, `activate`, `disconnect`, `migrate`, `fallback`, `fallback_settings`, `status`) with provider, endpoint host, masked key ID, result and IP. Never a secret. |
| **Logs** | Only `StorageError.toJSON()` (fixed code and hint), never an upstream body. Signed URLs are redacted by `redactUrl`. |

### Fail closed, with a capped fallback

When the bucket stops working (keys revoked, bucket deleted, account full), uploads are
**refused** with 503 `storage_unavailable` and the owner sees a banner. They are **not** silently
written to platform R2 (that would move the tenant's data and spend the platform's 10 GB).

The owner can opt in to **"keep accepting uploads in Tourney storage while my bucket is down"**:
those files go to platform R2, are marked `fallback = 1`, count against a cap of **1 to 100 MB
(default 25 MB)** per tournament, and are copied to the bucket by the next copy run (**Start copying**).
When the cap is full: 503 `fallback_full`.

Status machine (`worker/storage/policy.ts`):

| Event | Status after |
|---|---|
| New or edited bucket | `unverified` (uploads still go to platform R2) |
| Passing test, then **Use this bucket** | `active` |
| `auth`, `misconfig` or `quota` error from the provider | `failed` (uploads refused or fallback) |
| Three `network`/`unavailable`/`throttled`/`unknown` errors in a row | `degraded` (still tries the bucket) |
| A success while `degraded` | `active` |
| A passing **Test connection** while `failed` | `active` |
| Disconnect or replaced by another bucket | `disabled` (retired, keeps sealed keys while files remain) |

`failed` clears only through a passing test. **There is no automatic re-test cron** and no email to
owners (the app has no email): the design report proposed both; they are not built.

## Serving modes

Resolved per object when it is read (`worker/storage/policy.ts` `serveMode`). The account has
100,000 Worker requests a day for **all** tenants, so the goal is to keep image bytes off the Worker.

| Mode | When | What the browser does | Worker cost |
|---|---|---|---|
| **Public** | Step 5 of the last test passed and the provider has a public URL | New uploads are stored with the bucket's direct URL (`publicBaseUrl` + key) in `photo_url` / `logo_url`. A `/media/<key>` URL redirects there (302, cached 1 day). | 0 for direct URLs. 1 cached redirect per browser per day for `/media/<key>` URLs. |
| **Private links** | Bucket not public, provider can presign | URL is `/media/<key>`; the Worker answers a 302 to a presigned GET signed at the start of the hour and valid 3 hours (the same URL for everyone within the hour, so browsers cache it). | 1 redirect per image per browser per hour, no image bytes. |
| **Proxy** | Provider cannot do either | The Worker streams the object (edge-cached). | 1 request per view plus the bytes. |

Files copied from platform R2 keep their old `/media/<key>` value in the database (the copy updates
`media_objects`, not `players.photo_url`), so they are served through the redirect above. Old URLs
never break.

## Migration summary

| From → to | How | Notes |
|---|---|---|
| Platform R2 → own bucket | **Use this bucket**, then **Start copying** | 20 files per call, resumable, verified, source kept. |
| Own bucket → platform R2 | **Disconnect**, then **Copy photos back to Tourney storage** | Counts against the tournament's 100 MB platform quota; 403 `quota_media` if it would not fit. |
| Bucket A → bucket B | Connect B (A is retired), test, use it, copy | A's sealed keys are kept until its last file has been copied, then deleted. |

Existing uploads were registered by the 0007 backfill as `platform-r2` rows with unknown size (0).

## Operating notes

### Turning it on in production

1. Generate and store `CRED_KEK_V1` (`openssl rand -base64 32`, password manager) and set it as a
   Worker secret: [DEPLOY.md](./DEPLOY.md) step R5.
2. Open `/t/<slug>/admin/storage` as the owner: the page says whether storage is available.
3. Watch Workers Logs for `storage_put_failed`, `storage_serve_failed`, `storage_kek_invalid`.
   The CPU cost of a proxied upload to a bucket (SigV4 signing, AES-GCM open, the magic-byte check)
   has **not** been measured on a real Free isolate: check `cpuTime` after the first real upload.

### Rotating `CRED_KEK`

Keys are versioned: `CRED_KEK_V1`, `CRED_KEK_V2`, ... The **highest** version seals new rows; every
row records the version that sealed it (`storage_backends.key_version`) and opens with that one.

1. Generate a new 32-byte key and set `CRED_KEK_V2` as a Worker secret. Keep V1.
2. New saves and edits now seal with V2. Existing rows keep opening with V1.
3. Old rows move to V2 only when the owner saves the connection again (**Continue setup** / edit, then **Test connection**,
   with or without pasting the keys: the saved ones are opened and re-sealed, and `cache_gen` is
   bumped). **There is no bulk re-seal job in the Worker.** `resealIfStale` exists in
   `@tourney/storage/secrets` but nothing calls it yet.
4. Check what still uses V1:
   ```sql
   SELECT key_version, status, COUNT(*) AS rows_ FROM storage_backends GROUP BY key_version, status;
   ```
   Include retired (`disabled`) rows: they still hold sealed keys.
5. Delete the `CRED_KEK_V1` secret **only when no row uses version 1.** A row sealed with a
   version that no longer exists cannot be opened: its tournament's uploads and reads from that
   bucket fail (a plain 500, not a clean storage error) until the owner re-enters the keys.

If a KEK is **lost** (not rotated), every row sealed with it is unusable. Owners must disconnect and
reconnect (paste the keys again). Store it in the password manager next to `BETTER_AUTH_SECRET`.
The secret value must be 32 random bytes in base64; anything else makes the keyring invalid
(`storage_kek_invalid` is logged and saves answer 503).

On localhost (wrangler dev, tests) a fixed, public development key is used when no KEK is set. It is
never used on any other host.

### Console and support

- `/platform/tournaments` shows each tournament's backend (platform R2 or provider name), health
  (`ok`, `degraded`, `unreachable`), mode and size (see [PLATFORM_ADMIN.md](../PLATFORM_ADMIN.md)).
- Per-tournament history: `SELECT * FROM storage_audit WHERE tournament_id = ? ORDER BY at DESC`.
- Which files live where:
  ```sql
  SELECT backend_id, status, COUNT(*) AS files, SUM(size) AS bytes FROM media_objects
   WHERE tournament_id = ? GROUP BY backend_id, status;
  ```
  `status = 'missing'` means a copy found no source object.
- Limits per tournament: 100 MB and 600 files in platform R2 (8 GB platform-wide); up to 5,000
  tracked files in an own bucket (the bytes are the organiser's). See [FREE_TIER.md](./FREE_TIER.md).
- Deleting a tournament removes its platform-R2 files, its `storage_backends` row (and so the sealed keys) and its `media_objects` rows. **Files in the owner's own bucket are left untouched** (the app never deletes there).
- Tenant-content responsibility and a per-tournament kill switch for serving are **not** built; a
  platform admin can disable or delete the tournament.

### Rollback

The tables are additive. A code rollback leaves them in place, but the previous Worker only serves
platform R2: photos that live in an own bucket and are referenced as `/media/<key>` would 404 until
the code is back. Direct public URLs keep working. See DEPLOY.md "Rollback".

## Known gaps versus the research report

Not built (the report proposed them): a recent-sign-in requirement and an email to all owners when
storage changes (no email exists), a cron that re-tests failed buckets, a cron-driven background
migration (migration is driven by the page), a bulk key re-seal, per-tenant presigned browser
uploads (uploads always go through the Worker), AWS cross-account roles. Azure SAS expiry reminders
are not built either.
