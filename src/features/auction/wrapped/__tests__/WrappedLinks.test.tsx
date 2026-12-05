import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { WrappedLink, WrappedQrBadge, wrappedAsLink, wrappedQrHeight, wrappedQrPlacement } from '../WrappedLinks';

const sold = [{ status: 'sold' as const, allocation: null, winning_team_id: 't1' }];
const randomOnly = [{ status: 'sold' as const, allocation: 'random' as const, winning_team_id: 't1' }];

describe('wrappedQrPlacement', () => {
  it('puts the QR in the final squads board header once the rounds are done', () => {
    expect(wrappedQrPlacement({ status: 'completed', phase: 'done' }, sold)).toBe('header');
  });
  it('floats it top-right over the idle board when no rounds ran', () => {
    expect(wrappedQrPlacement({ status: 'completed', phase: 'auction' }, sold)).toBe('corner');
    expect(wrappedQrPlacement({ status: 'completed', phase: undefined }, sold)).toBe('corner');
  });
  it('keeps it off the randomiser round and the squad reveal', () => {
    expect(wrappedQrPlacement({ status: 'completed', phase: 'randomiser' }, sold)).toBeNull();
    expect(wrappedQrPlacement({ status: 'completed', phase: 'squad_reveal' }, sold)).toBeNull();
  });
  it('shows nothing before the auction is over or without a real sale', () => {
    expect(wrappedQrPlacement({ status: 'active', phase: 'auction' }, sold)).toBeNull();
    expect(wrappedQrPlacement({ status: 'completed', phase: 'done' }, randomOnly)).toBeNull();
    expect(wrappedQrPlacement(null, sold)).toBeNull();
  });
});

describe('WrappedQrBadge', () => {
  it('renders inline for a header, absolutely top-right as a corner badge', () => {
    const header = renderToStaticMarkup(<WrappedQrBadge url="https://tourney.example/t/x/wrapped" />);
    expect(header).toContain('data-wrapped-qr="header"');
    expect(header).not.toContain('absolute');
    expect(header).toContain('Auction Wrapped');
    const corner = renderToStaticMarkup(<WrappedQrBadge url="https://tourney.example/t/x/wrapped" corner />);
    expect(corner).toContain('data-wrapped-qr="corner"');
    expect(corner).toContain('top-12');
  });
  it('is about 100 px tall at 1080p (an ~82 px QR) and never under 74 px', () => {
    expect(wrappedQrHeight(1080)).toBeCloseTo(101.52, 1);
    expect(wrappedQrHeight(720)).toBe(74);
    expect(wrappedQrHeight(3000)).toBe(136);
  });
});

describe('phones: WrappedLink in place of the QR badge', () => {
  it('shows the link on phones (upright or on their side), the QR on desk screens and portrait TVs', () => {
    expect(wrappedAsLink(390, 844)).toBe(true);
    expect(wrappedAsLink(360, 800)).toBe(true);
    expect(wrappedAsLink(844, 390)).toBe(true);
    expect(wrappedAsLink(1920, 1080)).toBe(false);
    expect(wrappedAsLink(1280, 720)).toBe(false);
    expect(wrappedAsLink(1080, 1920)).toBe(false);
  });
  it('is a 44 px tap target, inline in a header or top-right as a corner link', () => {
    expect(wrappedQrHeight(844, true)).toBe(44);
    const header = renderToStaticMarkup(<MemoryRouter><WrappedLink to="/t/x/wrapped" /></MemoryRouter>);
    expect(header).toContain('href="/t/x/wrapped"');
    expect(header).toContain('data-wrapped-qr="header"');
    expect(header).not.toContain('absolute');
    const corner = renderToStaticMarkup(<MemoryRouter><WrappedLink to="/t/x/wrapped" corner /></MemoryRouter>);
    expect(corner).toContain('data-wrapped-qr="corner"');
    expect(corner).toContain('absolute');
  });
});
