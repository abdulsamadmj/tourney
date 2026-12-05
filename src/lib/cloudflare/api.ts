/**
 * Thin fetch wrapper for the Cloudflare Worker API. Same-origin by default (the Worker
 * serves the SPA); VITE_API_BASE points elsewhere only for unusual setups. The session
 * lives in an HttpOnly cookie, so requests just carry credentials.
 */
import { invalidateLiveSnapshots } from './liveCache';

export const API_BASE = (import.meta.env.VITE_API_BASE ?? '').replace(/\/+$/, '');

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
  constructor(status: number, message: string, code = 'error', details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export async function api<T>(method: Method, path: string, body?: unknown, init: RequestInit = {}): Promise<T> {
  if (method !== 'GET') invalidateLiveSnapshots();
  const headers = new Headers(init.headers);
  let payload: BodyInit | undefined;
  if (body instanceof Blob) {
    payload = body;
    if (!headers.has('content-type')) headers.set('content-type', body.type || 'application/octet-stream');
  } else if (body !== undefined) {
    payload = JSON.stringify(body);
    headers.set('content-type', 'application/json');
  }
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, { ...init, method, headers, body: payload, credentials: 'include' });
  } catch {
    throw new ApiError(0, 'Cannot reach the server. Check your connection and try again.', 'network');
  }
  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!res.ok) {
    const err = (data ?? {}) as { error?: string; code?: string; details?: unknown };
    throw new ApiError(res.status, err.error || `Request failed (${res.status})`, err.code, err.details);
  }
  return data as T;
}

export const get = <T,>(path: string) => api<T>('GET', path);
export const post = <T,>(path: string, body?: unknown) => api<T>('POST', path, body ?? {});
export const patch = <T,>(path: string, body: unknown) => api<T>('PATCH', path, body);
export const del = <T,>(path: string) => api<T>('DELETE', path);

/**
 * POST a file with upload progress (fetch cannot report it, so XMLHttpRequest). The browser sends
 * the Content-Length the Worker's streamed upload requires. Same errors as `api`.
 */
export function postFile<T>(path: string, file: Blob, onProgress?: (loaded: number, total: number) => void): Promise<T> {
  invalidateLiveSnapshots();
  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${API_BASE}${path}`);
    xhr.withCredentials = true;
    xhr.setRequestHeader('content-type', file.type || 'application/octet-stream');
    xhr.upload.onprogress = e => onProgress?.(e.loaded, e.lengthComputable ? e.total : file.size);
    xhr.onerror = () => reject(new ApiError(0, 'Cannot reach the server. Check your connection and try again.', 'network'));
    xhr.onabort = () => reject(new ApiError(0, 'The upload was cancelled.', 'aborted'));
    xhr.onload = () => {
      let data: unknown = null;
      try {
        data = xhr.responseText ? JSON.parse(xhr.responseText) : null;
      } catch {
        data = null;
      }
      if (xhr.status < 200 || xhr.status >= 300) {
        const err = (data ?? {}) as { error?: string; code?: string; details?: unknown };
        reject(new ApiError(xhr.status, err.error || `Request failed (${xhr.status})`, err.code, err.details));
        return;
      }
      onProgress?.(file.size, file.size);
      resolve(data as T);
    };
    xhr.send(file);
  });
}

/** WebSocket URL for a same-origin (or VITE_API_BASE) path. */
export function wsUrl(path: string): string {
  const base = API_BASE || window.location.origin;
  return base.replace(/^http/, 'ws') + path;
}
