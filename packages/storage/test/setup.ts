/**
 * Offline guard: the global fetch may only reach loopback (Miniflare, the fake S3 server).
 * Anything else throws like a network failure, so a test can never call a real provider by
 * accident. Live-provider tests opt out with STORAGE_LIVE=1.
 */
const realFetch = globalThis.fetch;

globalThis.fetch = (async (input: Request | string | URL, init?: RequestInit) => {
  const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const host = new URL(href).hostname;
  if (process.env.STORAGE_LIVE !== '1' && host !== '127.0.0.1' && host !== 'localhost' && host !== '[::1]') {
    throw new TypeError(`offline test guard: blocked fetch to ${host}`);
  }
  return realFetch(input, init);
}) as typeof fetch;
