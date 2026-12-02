/** JSON responses, typed HTTP errors and request-body parsing. */

export class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
  constructor(status: number, message: string, code = 'error', details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (message: string, details?: unknown) => new HttpError(400, message, 'bad_request', details);
export const unauthorized = (message = 'Sign in required') => new HttpError(401, message, 'unauthorized');
export const forbidden = (message = 'Forbidden') => new HttpError(403, message, 'forbidden');
export const notFound = (message = 'Not found') => new HttpError(404, message, 'not_found');
export const conflict = (message: string) => new HttpError(409, message, 'conflict');
/** 501 for a route whose handler a later work package fills in (see the `// WPn:` marker). */
export const notImplemented = (what: string) => new HttpError(501, `${what} is not implemented yet.`, 'not_implemented');

const API_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
};

export function json(data: unknown, status = 200, headers: HeadersInit = {}): Response {
  const h = new Headers(API_HEADERS);
  new Headers(headers).forEach((v, k) => h.append(k, v));
  return new Response(JSON.stringify(data), { status, headers: h });
}

export function errorResponse(err: unknown): Response {
  if (err instanceof HttpError) {
    return json({ error: err.message, code: err.code, ...(err.details ? { details: err.details } : {}) }, err.status);
  }
  const message = err instanceof Error ? err.message : String(err);
  // D1 constraint failures are client errors (duplicate name, bad foreign key, ...).
  if (/UNIQUE constraint failed/i.test(message)) return json({ error: 'Already exists: ' + uniqueField(message), code: 'conflict' }, 409);
  if (/FOREIGN KEY constraint failed/i.test(message)) return json({ error: 'Referenced record does not exist', code: 'bad_reference' }, 422);
  if (/CHECK constraint failed/i.test(message)) return json({ error: 'Value out of range: ' + message.replace(/^.*CHECK constraint failed:\s*/i, '').replace(/:\s*SQLITE_CONSTRAINT.*$/, ''), code: 'invalid' }, 422);
  console.error(JSON.stringify({ event: 'unhandled_error', message, stack: err instanceof Error ? err.stack : undefined }));
  return json({ error: 'Internal server error', code: 'internal' }, 500);
}

function uniqueField(message: string): string {
  const m = /UNIQUE constraint failed:\s*([\w.,\s]+)/i.exec(message);
  return m ? m[1].trim() : 'duplicate value';
}

const MAX_JSON_BYTES = 64 * 1024;

/** Parse a JSON object body (content-type checked, size-capped). */
export async function readJson<T = Record<string, unknown>>(request: Request, maxBytes = MAX_JSON_BYTES): Promise<T> {
  const type = request.headers.get('content-type') ?? '';
  if (!type.toLowerCase().startsWith('application/json')) throw badRequest('Expected application/json body');
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (declared > maxBytes) throw new HttpError(413, 'Request body too large', 'too_large');
  const text = await request.text();
  if (text.length > maxBytes) throw new HttpError(413, 'Request body too large', 'too_large');
  let parsed: unknown;
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch {
    throw badRequest('Malformed JSON body');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw badRequest('JSON body must be an object');
  return parsed as T;
}

// Small field readers for request bodies -------------------------------------------------

export function str(body: Record<string, unknown>, key: string, opts: { required?: boolean; max?: number } = {}): string | undefined {
  const v = body[key];
  if (v === undefined || v === null || v === '') {
    if (opts.required) throw badRequest(`${key} is required`);
    return undefined;
  }
  if (typeof v !== 'string') throw badRequest(`${key} must be a string`);
  if (v.length > (opts.max ?? 500)) throw badRequest(`${key} is too long`);
  return v;
}

export function int(body: Record<string, unknown>, key: string, opts: { required?: boolean; min?: number; max?: number } = {}): number | undefined {
  const v = body[key];
  if (v === undefined || v === null) {
    if (opts.required) throw badRequest(`${key} is required`);
    return undefined;
  }
  if (typeof v !== 'number' || !Number.isInteger(v)) throw badRequest(`${key} must be an integer`);
  if (opts.min !== undefined && v < opts.min) throw badRequest(`${key} must be >= ${opts.min}`);
  if (opts.max !== undefined && v > opts.max) throw badRequest(`${key} must be <= ${opts.max}`);
  return v;
}

/** Ids are UUIDs in production; the demo seed also uses short ids like `tm-1-1`. */
export const ID_RE = /^[A-Za-z0-9_-]{1,80}$/;

export function id(body: Record<string, unknown>, key: string, required = true): string | undefined {
  const v = str(body, key, { required, max: 80 });
  if (v !== undefined && !ID_RE.test(v)) throw badRequest(`${key} is not a valid id`);
  return v;
}

export const nowIso = () => new Date().toISOString();
