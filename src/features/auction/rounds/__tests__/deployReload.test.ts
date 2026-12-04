import { describe, expect, it } from 'vitest';
import { mainBundleOf } from '../useDeployReload';

describe('mainBundleOf', () => {
  it('finds the main module script in a built index.html', () => {
    const html = `<!doctype html><html><head>
      <script type="module" crossorigin src="/assets/index-BxY12_ab.js"></script>
      <link rel="modulepreload" crossorigin href="/assets/vendor-123.js">
      <link rel="stylesheet" crossorigin href="/assets/index-Cc9.css">
    </head><body><div id="root"></div></body></html>`;
    expect(mainBundleOf(html)).toBe('/assets/index-BxY12_ab.js');
  });
  it('normalises absolute URLs to the path', () => {
    expect(mainBundleOf('<script type="module" src="https://x.example/assets/index-abc.js"></script>')).toBe('/assets/index-abc.js');
  });
  it('is null for the dev index (no built bundle)', () => {
    expect(mainBundleOf('<script type="module" src="/src/main.tsx"></script>')).toBeNull();
  });
  it('changes when a new deploy is live', () => {
    const a = mainBundleOf('<script type="module" src="/assets/index-AAA.js"></script>');
    const b = mainBundleOf('<script type="module" src="/assets/index-BBB.js"></script>');
    expect(a).not.toBe(b);
  });
});
