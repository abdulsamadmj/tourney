/**
 * Where a captain's invite link opens (owner, 2026-12-10: "invite links with custom direction, so
 * that I can direct captains to the right screens so that they won't get lost"). The organiser
 * picks it when sharing the link; it rides in the URL fragment next to the token
 * (`/invite#<token>&to=lineup`), so, like the token, it never reaches the server in a page request.
 * The invite page signs the captain in as before, then opens the chosen captain screen of the
 * tournament the server named. Only these fixed screens are allowed: never an arbitrary URL.
 */
export const INVITE_DESTINATIONS = {
  auto: { label: 'Their squad (auction while it is live)', path: null, message: 'It opens your squad and the auction without a password.' },
  home: { label: 'Captain home', path: '/captain', message: 'It opens your captain home page without a password.' },
  squad: { label: 'Squad', path: '/captain/squad', message: 'It opens your squad without a password.' },
  auction: { label: 'Auction console', path: '/captain/auction', message: 'It opens the auction console without a password.' },
  matches: { label: 'Matches', path: '/captain/fixtures', message: 'It opens your matches without a password.' },
  lineup: { label: 'Next match lineup', path: '/captain/lineup/next', message: 'It opens the lineup of your next match without a password.' },
} as const;

export type InviteDestination = keyof typeof INVITE_DESTINATIONS;

export const isInviteDestination = (v: unknown): v is InviteDestination => typeof v === 'string' && Object.prototype.hasOwnProperty.call(INVITE_DESTINATIONS, v);

/** The invite URL that opens on `to` (`auto`: the link as it is). */
export function withDestination(url: string, to: InviteDestination): string {
  if (to === 'auto') return url;
  const hash = url.indexOf('#');
  if (hash < 0) return url;
  const [token] = url.slice(hash + 1).split('&');
  return `${url.slice(0, hash + 1)}${token}&to=${to}`;
}

/** The token and destination of an invite fragment (`<token>` or `<token>&to=<destination>`). */
export function parseInviteFragment(fragment: string): { token: string; to: InviteDestination } {
  const raw = fragment.replace(/^#/, '').trim();
  const [first, ...rest] = raw.split('&');
  let token = first;
  try {
    token = decodeURIComponent(first);
  } catch {
    // keep it as it came
  }
  const to = new URLSearchParams(rest.join('&')).get('to');
  return { token, to: isInviteDestination(to) ? to : 'auto' };
}

/**
 * Where to go after the invite sign-in: the chosen captain screen of the tournament in the
 * server's `redirect` when that is a captain page; anything else (organiser, player, referee
 * links, an `auto` link) goes where the server said.
 */
export function inviteRedirect(serverRedirect: string, to: InviteDestination): string {
  const path = INVITE_DESTINATIONS[to].path;
  const m = /^\/t\/([^/?#]+)\/captain(?:[/?#]|$)/.exec(serverRedirect);
  return path && m ? `/t/${m[1]}${path}` : serverRedirect;
}
