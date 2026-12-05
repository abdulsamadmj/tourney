/**
 * The link preview renderer's stub (worker/og/renderer.ts: one instance for the whole app). Kept
 * apart from the Durable Object class so routes can call it without importing `cloudflare:workers`
 * or puppeteer (and stay unit-testable in Node).
 */
export function ogRenderer(env: Env) {
  return env.OG_RENDERER.getByName('global');
}
