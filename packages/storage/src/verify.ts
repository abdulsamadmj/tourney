/**
 * The seven-step "Test connection" check. The step that fails narrows the cause: if the upload
 * fails after the bucket was found, the problem is permissions, not credentials.
 *
 * | # | id       | label                              | blocks saving |
 * |---|----------|------------------------------------|---------------|
 * | 1 | reach    | Can reach your storage             | yes           |
 * | 2 | bucket   | Can see your bucket                | yes           |
 * | 3 | upload   | Can upload                         | yes           |
 * | 4 | readback | Can read back                      | yes           |
 * | 5 | public   | Photos are public                  | no (private links instead) |
 * | 6 | cors     | This website is allowed (CORS)     | no            |
 * | 7 | delete   | Can delete                         | no (warns old photos pile up) |
 *
 * The probe object lives under the driver's key prefix with a random name and is always deleted.
 */
import { StorageError, type StorageErrorCode, type VerifyStepId, classifyError, errorFrom, networkKind } from './errors.js';
import { type HintKey, renderHint } from './hints.js';
import type { FetchLike, ProviderId, StorageDriver } from './types.js';
import { randomId, resolveFetch } from './util.js';

export const VERIFY_STEPS: readonly { id: VerifyStepId; n: number; label: string; blocking: boolean }[] = [
  { id: 'reach', n: 1, label: 'Can reach your storage', blocking: true },
  { id: 'bucket', n: 2, label: 'Can see your bucket', blocking: true },
  { id: 'upload', n: 3, label: 'Can upload', blocking: true },
  { id: 'readback', n: 4, label: 'Can read back', blocking: true },
  { id: 'public', n: 5, label: 'Photos are public', blocking: false },
  { id: 'cors', n: 6, label: 'This website is allowed (CORS)', blocking: false },
  { id: 'delete', n: 7, label: 'Can delete', blocking: false },
];

export type StepStatus = 'pass' | 'fail' | 'warn' | 'skip';

export interface VerifyStepResult {
  id: VerifyStepId;
  n: number;
  label: string;
  blocking: boolean;
  status: StepStatus;
  /** Why the step was skipped, e.g. "no public link address". */
  note?: string;
  error?: {
    code: StorageErrorCode;
    hint: HintKey;
    hintText: string;
    alsoHints: { hint: HintKey; text: string }[];
    providerCode?: string;
    status?: number;
  };
  durationMs: number;
}

export interface VerifyReport {
  /** Steps 1–4 passed: settings may be saved. */
  canSave: boolean;
  /** `public` when the anonymous probe passed, otherwise signed/private links. */
  mode: 'public' | 'private';
  steps: VerifyStepResult[];
  /** Key of the probe object, relative to the driver's prefix. */
  probeKey: string;
  /** False when the probe object may still be in the bucket. */
  cleanedUp: boolean;
}

export interface VerifyOptions {
  /** Run the anonymous public-URL probe (step 5) when the driver has a public URL. Default true. */
  publicProbe?: boolean;
  /** App origin for browser uploads (e.g. `https://tourney.example.com`). Enables step 6. */
  corsOrigin?: string;
  /** Fetch for the unauthenticated probes (steps 5 and 6). */
  fetch?: FetchLike;
  /** Per-step timeout. Default 8000 ms. */
  timeoutMs?: number;
  /** Sharpens hints with provider knowledge (GCS key delay, Wasabi regional URL). */
  provider?: ProviderId;
  /** Name generator for the probe object (tests). */
  random?: () => string;
  now?: () => Date;
}

const PROBE_PREFIX = '.tourney-check-';

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const t = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error('timeout'), { name: 'TimeoutError' })), ms);
  });
  return Promise.race([p, t]).finally(() => clearTimeout(timer));
}

function toStepError(e: unknown, step: VerifyStepId, o: VerifyOptions, bucketStepPassed: boolean): StorageError {
  if (e instanceof StorageError) {
    // Re-classify with the step so "AccessDenied on upload" becomes "the key is read-only".
    if (e.code === 'network' || e.code === 'invalid') return e;
    const c = classifyError({
      status: e.status,
      providerCode: e.providerCode,
      step,
      provider: o.provider,
      region: e.hintParams.region,
      bucket: e.hintParams.bucket,
      sasExpired: e.hint === 'sas_expired',
      bucketStepPassed,
    });
    // Errors without an upstream status or code (binding/memory faults) keep their own hint.
    const hasSignal = e.status !== undefined || e.providerCode !== undefined;
    return new StorageError({
      code: e.code,
      hint: hasSignal ? c.hint : e.hint,
      hintParams: { ...e.hintParams, ...c.hintParams },
      alsoHints: [...new Set([...e.alsoHints, ...c.alsoHints])],
      retryable: e.retryable,
      status: e.status,
      providerCode: e.providerCode,
      op: e.op,
    });
  }
  return errorFrom({ network: networkKind(e), step, provider: o.provider });
}

function describe(e: StorageError): VerifyStepResult['error'] {
  return {
    code: e.code,
    hint: e.hint,
    hintText: e.hintText,
    alsoHints: e.alsoHints.map((h) => ({ hint: h, text: renderHint(h, e.hintParams) })),
    providerCode: e.providerCode,
    status: e.status,
  };
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) if (a[i] !== b[i]) return false;
  return true;
}

export async function verifyConnection(driver: StorageDriver, o: VerifyOptions = {}): Promise<VerifyReport> {
  const timeoutMs = o.timeoutMs ?? 8000;
  const f = resolveFetch(o.fetch);
  const probeKey = `${PROBE_PREFIX}${(o.random ?? (() => randomId(8)))()}.txt`;
  const payload = new TextEncoder().encode(`tourney connection check ${probeKey}`);
  const results = new Map<VerifyStepId, VerifyStepResult>();
  let uploaded = false;
  let cleanedUp = true;
  let blocked = false;
  let bucketPassed = false;
  let isPublic = false;

  const record = (id: VerifyStepId, status: StepStatus, started: number, extra: Partial<VerifyStepResult> = {}) => {
    const def = VERIFY_STEPS.find((s) => s.id === id)!;
    results.set(id, { id, n: def.n, label: def.label, blocking: def.blocking, status, durationMs: Date.now() - started, ...extra });
  };

  const run = async (id: VerifyStepId, fn: () => Promise<StepStatus | { status: StepStatus; note?: string; error?: StorageError }>) => {
    const def = VERIFY_STEPS.find((s) => s.id === id)!;
    const started = Date.now();
    if (blocked) {
      record(id, 'skip', started, { note: 'An earlier step failed.' });
      return;
    }
    try {
      const r = await withTimeout(fn(), timeoutMs);
      if (typeof r === 'string') record(id, r, started);
      else record(id, r.status, started, { note: r.note, error: r.error ? describe(r.error) : undefined });
    } catch (e) {
      const se = toStepError(e, id, o, bucketPassed);
      record(id, def.blocking ? 'fail' : 'warn', started, { error: describe(se) });
      if (def.blocking) blocked = true;
    }
  };

  // 1. Reach: any HTTP answer from a signed HEAD on the bucket counts; redirects do not.
  await run('reach', async () => {
    if (!driver.ping) return { status: 'pass', note: 'Built-in storage; nothing to reach over the network.' };
    const r = await driver.ping();
    if (r.status >= 300 && r.status < 400) {
      throw errorFrom({ status: r.status, region: r.region, step: 'reach', provider: o.provider, op: 'ping' });
    }
    return 'pass';
  });

  // 2. Bucket: ListObjectsV2 max-keys=1 under the prefix (never ListBuckets).
  await run('bucket', async () => {
    await driver.list('', { limit: 1 });
    bucketPassed = true;
    return 'pass';
  });

  // 3. Upload.
  await run('upload', async () => {
    await driver.put(probeKey, payload, { contentType: 'text/plain', cacheControl: 'no-store' });
    uploaded = true;
    return 'pass';
  });

  // 4. Read back and compare bytes.
  await run('readback', async () => {
    const obj = await driver.get(probeKey);
    if (!obj) throw new StorageError({ code: 'not_found', hint: 'read_back_mismatch', op: 'get' });
    const got = new Uint8Array(await obj.arrayBuffer());
    if (!bytesEqual(got, payload)) throw new StorageError({ code: 'unknown', hint: 'read_back_mismatch', op: 'get' });
    return 'pass';
  });

  // 5. Public probe: anonymous GET of publicBaseUrl + key. Failure means private mode, not an error.
  await run('public', async () => {
    const url = driver.publicUrl?.(probeKey) ?? null;
    if (!url || o.publicProbe === false) {
      return { status: 'skip', note: 'No public link address: photos will use private, expiring links.' };
    }
    let res: Response;
    try {
      res = await f(url, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) {
      return { status: 'warn', error: errorFrom({ network: networkKind(e), step: 'public', provider: o.provider }) };
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return { status: 'warn', error: errorFrom({ status: res.status, step: 'public', provider: o.provider }) };
    }
    const got = new Uint8Array(await res.arrayBuffer());
    if (!bytesEqual(got, payload)) {
      return { status: 'warn', error: errorFrom({ status: 404, step: 'public', provider: o.provider }) };
    }
    isPublic = true;
    return 'pass';
  });

  // 6. CORS: a server-side stand-in for the browser preflight on a presigned PUT. The app's
  //    browser can run the real check with `presignPut` and `fetch` when the organiser clicks Test.
  await run('cors', async () => {
    if (!o.corsOrigin) return { status: 'skip', note: 'Uploads go through our server, so no CORS rule is needed.' };
    if (!driver.presignPut) return { status: 'skip', note: 'This storage does not support direct browser uploads.' };
    const signed = await driver.presignPut(`${probeKey}.cors`, { expiresIn: 300, contentType: 'image/webp' });
    let res: Response;
    try {
      res = await f(signed.url, {
        method: 'OPTIONS',
        headers: {
          origin: o.corsOrigin,
          'access-control-request-method': 'PUT',
          'access-control-request-headers': Object.keys(signed.headers).join(','),
        },
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      return { status: 'warn', error: errorFrom({ corsBlocked: true, step: 'cors' }) };
    }
    await res.body?.cancel().catch(() => {});
    const allowOrigin = res.headers.get('access-control-allow-origin');
    const allowMethods = (res.headers.get('access-control-allow-methods') ?? '').toUpperCase();
    const ok = res.ok && (allowOrigin === '*' || allowOrigin === o.corsOrigin) && /\bPUT\b/.test(allowMethods);
    return ok ? 'pass' : { status: 'warn', error: errorFrom({ corsBlocked: true, step: 'cors' }) };
  });

  // 7. Delete (also the cleanup). Runs even after a failed read-back so the probe never lingers.
  const deleteStarted = Date.now();
  if (uploaded) {
    try {
      await withTimeout(driver.delete(probeKey), timeoutMs);
      const still = await withTimeout(driver.head(probeKey), timeoutMs).catch(() => null);
      if (still) throw new StorageError({ code: 'auth', hint: 'cannot_delete', op: 'delete' });
      record('delete', 'pass', deleteStarted);
    } catch (e) {
      cleanedUp = false;
      record('delete', 'warn', deleteStarted, { error: describe(toStepError(e, 'delete', o, bucketPassed)) });
    }
  } else {
    record('delete', 'skip', deleteStarted, { note: 'Nothing was uploaded.' });
  }

  const steps = VERIFY_STEPS.map((s) => results.get(s.id)!);
  const canSave = steps.filter((s) => s.blocking).every((s) => s.status === 'pass');
  return { canSave, mode: isPublic ? 'public' : 'private', steps, probeKey, cleanedUp };
}
