/**
 * Captain views: a player card / row opens the player details dialog (src/features/captain/
 * PlayerDetailsDialog.tsx). The dialog shows what the captain already has, the phone only for
 * their own squad, and never ratings or stats. The WhatsApp button inside a card keeps opening the
 * chat without opening the dialog; Enter / Space open it from the keyboard.
 */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Player, Team } from '@/types/database.types';
import {
  PlayerDetailsBody,
  cardTriggerProps,
  fromNestedControl,
  joinLabel,
  joinedWhen,
  toEntries,
  type SquadPlayerEntry,
} from '@/features/captain/PlayerDetailsDialog';
import { PlayerCard, activateOnKey } from '@/components/ui/PlayerCard';
import { WhatsAppButton } from '@/components/ui/WhatsAppButton';

vi.mock('@/theme/ThemeProvider', () => ({ useTheme: () => ({ themeId: 'deadline-day' }) }));

const PHONE = '+919876500000';

const player = (over: Partial<Player> = {}): Player => ({
  id: 'p1',
  tournament_id: 't1',
  full_name: 'Asha Kumar',
  nickname: 'The Wall',
  photo_url: null,
  position: 'DEF',
  player_number: 4,
  rating: 93,
  stats: { goals: 77, assists: 55 } as Player['stats'],
  notes: 'Left-footed. Free on Sundays only.',
  registration_status: 'auction_pool',
  created_at: '2026-12-01T10:00:00.000Z',
  updated_at: '2026-12-01T10:00:00.000Z',
  ...over,
});

const entry = (over: Partial<SquadPlayerEntry['member']> = {}, extra: Partial<SquadPlayerEntry> = {}, p: Partial<Player> = {}): SquadPlayerEntry => ({
  member: {
    id: 'm1',
    player_id: 'p1',
    assignment_type: 'auction_acquired',
    acquisition_price: 120,
    jersey_number: 14,
    assigned_at: '2026-12-05T12:00:00.000Z',
    ...over,
  },
  player: player(p),
  ...extra,
});

const team = { name: 'Kerala Tuskers FC', primary_color: '#d11', secondary_color: '#ffffff', logo_url: null } as Pick<Team, 'name' | 'primary_color' | 'secondary_color' | 'logo_url'>;

const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('PlayerDetailsBody', () => {
  it('shows photo (initials), name, nickname, position, shirt number, team, how and when they joined, notes', () => {
    const html = renderToStaticMarkup(<PlayerDetailsBody entry={entry()} team={team} titleId="t" />);
    const t = text(html);
    expect(t).toContain('Asha Kumar');
    expect(t).toContain('The Wall');
    expect(t).toContain('Defender');
    expect(t).toContain('DEF');
    expect(t).toContain('#14'); // squad jersey number wins over player_number
    expect(t).toContain('Kerala Tuskers FC');
    expect(t).toContain('AK'); // initials without a photo
    expect(t).toContain('Bought at auction for 120 TKN');
    expect(t).toContain('When');
    expect(t).toContain('2026');
    expect(t).toContain('Organiser notes');
    expect(t).toContain('Free on Sundays only.');
    expect(html).toContain('id="t"');
  });

  it('never shows ratings or stats', () => {
    const t = text(renderToStaticMarkup(<PlayerDetailsBody entry={entry()} team={team} phone={PHONE} ownSquad />));
    expect(t).not.toMatch(/\bOVR\b|rating|\b93\b|\b77\b|\b55\b|goals|assists/i);
  });

  it('own squad: formatted phone, a WhatsApp button and a call link', () => {
    const html = renderToStaticMarkup(<PlayerDetailsBody entry={entry()} team={team} phone={PHONE} ownSquad />);
    expect(text(html)).toContain('+91 98765 00000');
    expect(html).toContain('href="https://wa.me/919876500000"');
    expect(html).toContain(`href="tel:${PHONE}"`);
    expect(html).toContain('data-testid="player-details-whatsapp"');
    expect(html).toContain('data-testid="player-details-call"');
  });

  it('own squad without a number says so, with no links', () => {
    const html = renderToStaticMarkup(<PlayerDetailsBody entry={entry()} team={team} phone={null} ownSquad />);
    expect(text(html)).toContain('No phone number on file');
    expect(html).not.toContain('wa.me');
    expect(html).not.toContain('tel:');
  });

  it('a player outside the captain’s squad gets no phone, even if one is passed', () => {
    const html = renderToStaticMarkup(<PlayerDetailsBody entry={entry()} team={team} phone={PHONE} />);
    expect(html).not.toContain('98765');
    expect(html).not.toContain('wa.me');
    expect(html).not.toContain('tel:');
    expect(html).not.toContain('player-details-contact');
  });

  it('leaves out an empty nickname, number and notes', () => {
    const html = renderToStaticMarkup(
      <PlayerDetailsBody entry={entry({ jersey_number: null }, {}, { nickname: null, player_number: null, notes: '  ' })} team={null} />,
    );
    expect(html).not.toContain('player-details-number');
    expect(html).not.toContain('player-details-notes');
    expect(html).not.toContain('player-details-team');
    expect(html).not.toContain('“');
  });
});

describe('how and when a player joined', () => {
  it('captain / pre-registered / replacement / bought / randomiser (explicit or a 0 TKN acquisition)', () => {
    expect(joinLabel(entry({ assignment_type: 'captain', acquisition_price: 0 }))).toBe('Captain');
    expect(joinLabel(entry({ assignment_type: 'pre_registered', acquisition_price: 0 }))).toBe('Pre-registered');
    expect(joinLabel(entry({ assignment_type: 'replacement' }))).toBe('Replacement');
    expect(joinLabel(entry({ acquisition_price: 85 }))).toBe('Bought at auction for 85 TKN');
    expect(joinLabel(entry({ acquisition_price: 0 }, { randomised: true }))).toBe('Randomiser pick (free)');
    expect(joinLabel(entry({ acquisition_price: 0 }))).toBe('Randomiser pick (free)');
    expect(joinLabel(entry({ acquisition_price: 85 }, { randomised: false }))).toBe('Bought at auction for 85 TKN');
  });

  it('uses the sale time for auction players, else assigned_at; nothing for a bad date', () => {
    const sold = joinedWhen(entry({}, { auctionedAt: '2026-12-06T12:00:00.000Z' }));
    const assigned = joinedWhen(entry());
    expect(sold).toMatch(/6 Dec 2026/);
    expect(assigned).toMatch(/5 Dec 2026/);
    expect(joinedWhen(entry({ assignment_type: 'pre_registered' }, { auctionedAt: '2026-12-06T12:00:00.000Z' }))).toBe(assigned);
    expect(joinedWhen(entry({ assigned_at: 'nope' }))).toBeNull();
  });

  it('toEntries drops members without a player', () => {
    const m = entry().member;
    expect(toEntries([{ ...m, player: player() }, { ...m, id: 'm2', player: undefined }]).map(e => e.member.id)).toEqual(['m1']);
  });
});

/* A minimal element tree for the click / key handlers (the unit suite has no DOM). */
class El {
  parent: El | null = null;
  constructor(readonly tag: string, readonly role: string | null = null) {}
  add(child: El) {
    child.parent = this;
    return child;
  }
  matches(sel: string) {
    return sel.split(',').some(s => {
      s = s.trim();
      return s === this.tag || (s === '[role="button"]' && this.role === 'button');
    });
  }
  closest(sel: string): El | null {
    for (let n: El | null = this; n; n = n.parent) if (n.matches(sel)) return n;
    return null;
  }
  contains(other: El) {
    for (let n: El | null = other; n; n = n.parent) if (n === this) return true;
    return false;
  }
}

describe('card -> dialog triggers', () => {
  const card = new El('article', 'button');
  const name = card.add(new El('h4'));
  const whatsapp = card.add(new El('a'));
  const glyph = whatsapp.add(new El('svg'));
  const click = (target: El, currentTarget: El = card) => ({ target, currentTarget }) as unknown as React.MouseEvent<HTMLElement>;

  it('marks the card as opening a dialog, and a click on it opens the dialog with the card as opener', () => {
    const open = vi.fn();
    const props = cardTriggerProps('p1', open);
    expect(props['aria-haspopup']).toBe('dialog');
    expect(props['data-player-card']).toBe('p1');
    props.onClick(click(name));
    props.onClick(click(card));
    expect(open).toHaveBeenCalledTimes(2);
    expect(open).toHaveBeenLastCalledWith(card);
  });

  it('a click on the WhatsApp button inside a card does not open the dialog', () => {
    const open = vi.fn();
    const props = cardTriggerProps('p1', open);
    props.onClick(click(glyph));
    props.onClick(click(whatsapp));
    expect(open).not.toHaveBeenCalled();
    expect(fromNestedControl(glyph as unknown as Element, card as unknown as Element)).toBe(true);
    expect(fromNestedControl(name as unknown as Element, card as unknown as Element)).toBe(false);
  });

  it('the WhatsApp button stops the click from reaching the card', () => {
    const el = WhatsAppButton({ phone: PHONE, name: 'Asha Kumar' }) as React.ReactElement<{ onClick: (e: unknown) => void }>;
    const stopPropagation = vi.fn();
    el.props.onClick({ stopPropagation });
    expect(stopPropagation).toHaveBeenCalledTimes(1);
  });

  it('Enter and Space open it from the keyboard; other keys and keys on nested controls do not', () => {
    const open = vi.fn();
    const onKeyDown = activateOnKey(open);
    const key = (k: string, target: El = card) => {
      const preventDefault = vi.fn();
      onKeyDown({ key: k, target, currentTarget: card, preventDefault } as unknown as React.KeyboardEvent<HTMLElement>);
      return preventDefault;
    };
    expect(key('Enter')).toHaveBeenCalled();
    expect(key(' ')).toHaveBeenCalled();
    expect(open).toHaveBeenCalledTimes(2);
    expect(open).toHaveBeenLastCalledWith(card);
    key('a');
    key('Tab');
    key('Enter', whatsapp);
    expect(open).toHaveBeenCalledTimes(2);
  });

  it('a clickable PlayerCard is a focusable button that says it opens a dialog', () => {
    const html = renderToStaticMarkup(
      <PlayerCard player={player()} onClick={() => undefined} hasPopup="dialog" ariaLabel="Asha Kumar: details" dataAttrs={{ 'data-player-card': 'p1' }} />,
    );
    expect(html).toContain('role="button"');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toContain('aria-label="Asha Kumar: details"');
    expect(html).toContain('data-player-card="p1"');
    expect(html).toContain('focus-visible:outline-2');
    // Without onClick it stays a plain card.
    const plain = renderToStaticMarkup(<PlayerCard player={player()} hasPopup="dialog" />);
    expect(plain).not.toContain('role="button"');
    expect(plain).not.toContain('aria-haspopup');
  });
});

describe('PlayerDetailsBody match stats (player module)', () => {
  const matchStats = {
    player_id: 'p1',
    team_id: 't1',
    matches: 6,
    starts: 4,
    goals: 3,
    assists: 2,
    own_goals: 0,
    penalties_scored: 1,
    yellow_cards: 1,
    red_cards: 0,
    wins: 4,
    clean_sheets: 0,
  };
  it('shows apps, goals, assists and cards when given, never the rating attributes', () => {
    const html = renderToStaticMarkup(<PlayerDetailsBody entry={entry()} team={team} matchStats={matchStats} />);
    const t = text(html);
    expect(html).toContain('data-testid="player-details-match-stats"');
    expect(t).toMatch(/6 Apps/);
    expect(t).toMatch(/3 Goals/);
    expect(t).toMatch(/2 Assists/);
    expect(t).toMatch(/1 Yellow/);
    expect(t).not.toMatch(/\bOVR\b|rating|\b93\b|\b77\b|\b55\b/i);
  });
  it('no stats block without stats', () => {
    expect(renderToStaticMarkup(<PlayerDetailsBody entry={entry()} team={team} />)).not.toContain('player-details-match-stats');
  });
});
