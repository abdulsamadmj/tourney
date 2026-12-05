import { describe, expect, it, vi } from 'vitest';
import { enterFullscreen, exitFullscreen, fullscreenSupported, isFullscreen } from '../lib/immersive';

function fakeDoc(opts: { enabled?: boolean; webkit?: boolean; fail?: boolean } = {}) {
  const d: Record<string, unknown> = {};
  const el: Record<string, unknown> = {};
  const enter = vi.fn(async () => {
    if (opts.fail) throw new Error('not allowed');
    d[opts.webkit ? 'webkitFullscreenElement' : 'fullscreenElement'] = el;
  });
  if (opts.webkit) {
    d.webkitFullscreenEnabled = opts.enabled ?? true;
    el.webkitRequestFullscreen = enter;
    d.webkitExitFullscreen = vi.fn(async () => (d.webkitFullscreenElement = null));
  } else {
    d.fullscreenEnabled = opts.enabled ?? true;
    el.requestFullscreen = enter;
    d.exitFullscreen = vi.fn(async () => (d.fullscreenElement = null));
  }
  d.documentElement = el;
  return { doc: d as unknown as Document, enter };
}

describe('immersive (captain full screen)', () => {
  it('enters and leaves full screen with the standard API', async () => {
    const { doc, enter } = fakeDoc();
    expect(fullscreenSupported(doc)).toBe(true);
    expect(await enterFullscreen(doc)).toBe(true);
    expect(enter).toHaveBeenCalledOnce();
    expect(isFullscreen(doc)).toBe(true);
    expect(await enterFullscreen(doc)).toBe(true); // already in: no second request
    expect(enter).toHaveBeenCalledOnce();
    await exitFullscreen(doc);
    expect(isFullscreen(doc)).toBe(false);
  });

  it('uses the webkit-prefixed API when that is all there is', async () => {
    const { doc } = fakeDoc({ webkit: true });
    expect(await enterFullscreen(doc)).toBe(true);
    expect(isFullscreen(doc)).toBe(true);
  });

  it('does nothing where full screen is unsupported, and survives a refused request', async () => {
    const off = fakeDoc({ enabled: false });
    expect(fullscreenSupported(off.doc)).toBe(false);
    expect(await enterFullscreen(off.doc)).toBe(false);
    expect(off.enter).not.toHaveBeenCalled();
    const refused = fakeDoc({ fail: true });
    expect(await enterFullscreen(refused.doc)).toBe(false);
  });
});
