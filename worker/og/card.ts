/**
 * The server card page of a tournament's link preview (src/lib/og/cardHtml.ts) with the shared card
 * stylesheet src/features/og/og.css, bundled as text (wrangler.jsonc `rules`).
 */
import OG_CSS from '../../src/features/og/og.css';
import { ogCardHtml } from '../../src/lib/og/cardHtml';
import type { OgKind } from '../../src/lib/og/contract';
import type { OgFacts } from './facts';

export function cardHtmlOf(facts: OgFacts, kind: OgKind, origin: string): string {
  return ogCardHtml({ kind, data: facts.data, origin, css: OG_CSS });
}
