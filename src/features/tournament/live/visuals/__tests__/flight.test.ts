import { describe, expect, it } from 'vitest';
import { inViewport, visibleCentre } from '../DrawReveal';

/** The crest's flight target on a scrolling phone board (390 x 667 viewport). */
describe('draw reveal flight target', () => {
  const box = (left: number, top: number, width = 40, height = 40) => ({ left, top, width, height });

  it('a slot is in view when its centre is on screen', () => {
    expect(inViewport(box(20, 300), 390, 667)).toBe(true);
    expect(inViewport(box(20, 700), 390, 667)).toBe(false); // scrolled below the fold
    expect(inViewport(box(20, -80), 390, 667)).toBe(false); // scrolled above
    expect(inViewport(box(20, 300, 0, 0), 390, 667)).toBe(false); // not laid out
  });

  it('an unseen slot: fly to the middle of the visible part of the board', () => {
    // Board from y=100 to y=1300, only 100..667 on screen.
    const r = visibleCentre(box(0, 100, 390, 1200), box(0, 0, 40, 40), 390, 667);
    expect(r).toEqual({ left: 175, top: (100 + 667) / 2 - 20, width: 40, height: 40 });
    // Board entirely off screen: the viewport centre.
    expect(visibleCentre(box(0, 900, 390, 400), box(0, 0, 40, 40), 390, 667)).toEqual({ left: 175, top: 667 / 2 - 20, width: 40, height: 40 });
  });
});
