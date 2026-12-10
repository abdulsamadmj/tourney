/**
 * Live match updates for the WhatsApp group (pure: no I/O, unit-tested in events.test.mjs).
 *
 * `announcements(prev, next)` compares two polls of the tournament (live matches with their
 * events, the flow stage and the matches list) and returns what to post, oldest first. Each has a
 * stable `key` (posted keys are remembered in state.json, so a restart never posts twice).
 */

/** Event kinds that become a post (others, like fouls and corners, stay off the group). */
export const POSTED_KINDS = new Set(['kickoff', 'goal', 'own_goal', 'penalty_goal', 'yellow_card', 'red_card', 'second_yellow', 'half_time', 'full_time']);

const GOALS = new Set(['goal', 'own_goal', 'penalty_goal']);

/** Display name of a player id, from the teams' squads. */
export function playerName(teams, playerId) {
  if (!playerId) return null;
  for (const t of teams) {
    for (const m of t.members ?? []) {
      const p = m.player ?? m;
      if (p?.id === playerId) return p.nickname || p.full_name || null;
    }
  }
  return null;
}

const teamOf = (teams, id) => teams.find(t => t.id === id) ?? null;

/** Running score after each event (goals only; shoot-out kicks are not goals). */
export function scoreAfter(match, eventId) {
  let home = 0;
  let away = 0;
  for (const e of [...(match.events ?? [])].sort(byTime)) {
    if (GOALS.has(e.kind)) {
      if (e.team_id && e.team_id === match.home_team_id) home++;
      else if (e.team_id && e.team_id === match.away_team_id) away++;
    }
    if (e.id === eventId) break;
  }
  return { home, away };
}

function byTime(a, b) {
  return (a.created_at ?? '').localeCompare(b.created_at ?? '') || (a.minute ?? 0) - (b.minute ?? 0);
}

const STAGE_NAME = { group: 'Group stage', quarter_final: 'Quarter-final', semi_final: 'Semi-final', third_place: 'Losers’ final', final: 'Final' };
export function matchTitle(m) {
  const c = m.code ?? '';
  if (c === 'F') return 'Final';
  if (c === '3P') return 'Losers’ final';
  let x = /^SF(\d+)$/.exec(c);
  if (x) return `Semi-final ${x[1]}`;
  x = /^G-([A-Z]+)-\d+$/.exec(c);
  if (x) return `Group ${x[1]}`;
  return STAGE_NAME[m.stage] ?? 'Match';
}

/** One post for one match event, or null when the kind is not posted. */
export function eventAnnouncement(match, e, teams) {
  if (!POSTED_KINDS.has(e.kind)) return null;
  const home = teamOf(teams, match.home_team_id);
  const away = teamOf(teams, match.away_team_id);
  const hn = home?.name ?? 'Home';
  const an = away?.name ?? 'Away';
  const title = matchTitle(match);
  const base = { key: `ev:${e.id}`, matchId: match.match_id, title, home, away, minute: e.minute ?? null };
  const team = teamOf(teams, e.team_id);
  const who = playerName(teams, e.player_id);
  const min = e.minute != null ? `${e.minute}'` : '';
  if (GOALS.has(e.kind)) {
    const s = scoreAfter(match, e.id);
    const label = e.kind === 'own_goal' ? 'OWN GOAL' : e.kind === 'penalty_goal' ? 'PENALTY GOAL' : 'GOAL';
    const by = e.kind === 'own_goal' ? (who ? `${who} (own goal)` : 'Own goal') : who;
    return {
      ...base,
      kind: 'goal',
      headline: `${label}!`,
      score: s,
      detail: [by, min].filter(Boolean).join(' · '),
      forTeam: team,
      caption: `⚽ ${label}! ${hn} ${s.home}–${s.away} ${an}${by ? ` · ${by}` : ''}${min ? ` ${min}` : ''} (${title})`,
      speech: `${label === 'GOAL' ? 'Goal' : label === 'OWN GOAL' ? 'Own goal' : 'Penalty scored'} for ${team?.name ?? 'the team'}!${who && e.kind !== 'own_goal' ? ` Scored by ${who}.` : ''} ${hn} ${s.home}, ${an} ${s.away}.`,
      sfx: 'goal',
    };
  }
  if (e.kind === 'red_card' || e.kind === 'second_yellow') {
    const s = scoreAfter(match, e.id);
    return {
      ...base,
      kind: 'red',
      headline: 'RED CARD',
      score: s,
      detail: [who, team?.name, min].filter(Boolean).join(' · '),
      forTeam: team,
      caption: `🟥 Red card${who ? `: ${who}` : ''} (${team?.name ?? ''})${min ? ` ${min}` : ''}. ${hn} ${s.home}–${s.away} ${an}`,
      speech: `Red card${who ? ` for ${who}` : ''}${team ? ` of ${team.name}` : ''}. ${team?.name ?? 'They'} are down to fewer players.`,
      sfx: 'whistle',
    };
  }
  if (e.kind === 'yellow_card') {
    const s = scoreAfter(match, e.id);
    return {
      ...base,
      kind: 'yellow',
      headline: 'YELLOW CARD',
      score: s,
      detail: [who, team?.name, min].filter(Boolean).join(' · '),
      forTeam: team,
      caption: `🟨 Yellow card${who ? `: ${who}` : ''} (${team?.name ?? ''})${min ? ` ${min}` : ''}`,
    };
  }
  if (e.kind === 'kickoff') {
    const second = (e.period ?? 1) === 2;
    const s = scoreAfter(match, e.id);
    return {
      ...base,
      kind: second ? 'second_half' : 'kickoff',
      headline: second ? 'SECOND HALF' : 'KICK-OFF',
      score: s,
      detail: second ? `${hn} ${s.home}–${s.away} ${an}` : match.venue ?? '',
      caption: second ? `▶️ Second half under way: ${hn} ${s.home}–${s.away} ${an}` : `🔔 Kick-off! ${hn} v ${an} (${title})`,
      speech: second ? `The second half is under way. ${hn} ${s.home}, ${an} ${s.away}.` : `And we are off! ${hn} against ${an}, ${title}.`,
      sfx: 'whistle',
    };
  }
  if (e.kind === 'half_time') {
    const s = scoreAfter(match, e.id);
    return {
      ...base,
      kind: 'half_time',
      headline: 'HALF TIME',
      score: s,
      detail: title,
      caption: `⏸️ Half time: ${hn} ${s.home}–${s.away} ${an}`,
      speech: `Half time. ${hn} ${s.home}, ${an} ${s.away}.`,
      sfx: 'whistle2',
    };
  }
  if (e.kind === 'full_time') {
    const s = scoreAfter(match, e.id);
    const pens = match.home_pens != null && match.away_pens != null ? { home: match.home_pens, away: match.away_pens } : null;
    const winner = teamOf(teams, match.winner_team_id) ?? (s.home > s.away ? home : s.away > s.home ? away : null);
    const pensText = pens ? ` (${pens.home}–${pens.away} on penalties)` : '';
    return {
      ...base,
      kind: 'full_time',
      headline: 'FULL TIME',
      score: s,
      pens,
      detail: winner ? `${winner.name} win${pensText}` : 'A draw',
      forTeam: winner,
      caption: `🏁 Full time: ${hn} ${s.home}–${s.away} ${an}${pensText}${winner ? ` · ${winner.name} win` : ''} (${title})`,
      speech: `Full time! ${hn} ${s.home}, ${an} ${s.away}.${pens ? ` ${winner?.name ?? ''} win it on penalties, ${Math.max(pens.home, pens.away)} to ${Math.min(pens.home, pens.away)}.` : winner ? ` ${winner.name} take the win.` : ' Honours even.'}`,
      sfx: 'whistle3',
    };
  }
  return null;
}

/**
 * What to post between two polls. `prev` null = the first poll: nothing is posted for what is
 * already there (the caller marks those keys as seen), so starting mid-match does not replay it.
 * Poll = { stage, liveMatches, matches } (matches: the tournament's compact matches, for the
 * knockout line-up and the champions).
 */
/** Before its kick-off time, the first match of a run is announced this early (minutes). */
export const UP_NEXT_LEAD_MIN = 20;

/** Kick-off time as people read it (the laptop's clock, the venue's time zone): "6:15 PM", "Sat 13 Dec". */
function when(iso) {
  const d = new Date(iso);
  return {
    time: d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true }),
    day: d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }),
  };
}

/** The next match to kick off: the earliest scheduled one with both teams known (null: none). */
export function nextScheduled(matches) {
  const at = m => Date.parse(m.scheduled_at ?? '') || Infinity;
  return [...(matches ?? [])].filter(m => m.status === 'scheduled' && m.home_team_id && m.away_team_id).sort((a, b) => at(a) - at(b))[0] ?? null;
}

/** "Up next" for one compact match. */
export function upNextAnnouncement(m, teams) {
  const h = teamOf(teams, m.home_team_id)?.name ?? 'TBC';
  const a = teamOf(teams, m.away_team_id)?.name ?? 'TBC';
  const w = m.scheduled_at ? when(m.scheduled_at) : null;
  const where = [w ? `${w.time} (${w.day})` : null, m.venue].filter(Boolean).join(' · ');
  return { key: `next:${m.id}`, kind: 'up_next', matchId: m.id, caption: `⏭️ Up next: ${h} v ${a}${where ? ` · ${where}` : ''} (${matchTitle(m)})` };
}

export function announcements(prev, next, teams, now = Date.now()) {
  if (next.sport === 'badminton') return badmintonAnnouncements(prev, next, teams, now);
  const out = [];
  for (const m of next.liveMatches ?? []) {
    for (const e of [...(m.events ?? [])].sort(byTime)) {
      const a = eventAnnouncement(m, e, teams);
      if (a) out.push(a);
    }
  }
  // Up next: the next match, while nothing is in play: right after a full time (it follows the
  // result) or ahead of its kick-off (the first match of the day). Posted once per match (its key).
  const upcoming = nextScheduled(next.matches);
  if (upcoming) {
    const justEnded = out.some(x => x.kind === 'full_time');
    const nothingOn = !(next.liveMatches ?? []).some(m => m.status === 'live' || m.status === 'half_time');
    const soon = (Date.parse(upcoming.scheduled_at ?? '') || Infinity) - now <= UP_NEXT_LEAD_MIN * 60_000;
    if (nothingOn && (justEnded || soon)) out.push(upNextAnnouncement(upcoming, teams));
  }
  if (prev && prev.stage !== next.stage) {
    if (next.stage === 'knockout') {
      const ties = (next.matches ?? []).filter(m => /^(SF\d+|QF\d+)$/.test(m.code ?? '')).sort((a, b) => (a.code ?? '').localeCompare(b.code ?? ''));
      if (ties.length) {
        const names = ties.map(t => `${matchTitle(t)}: ${teamOf(teams, t.home_team_id)?.name ?? 'TBC'} v ${teamOf(teams, t.away_team_id)?.name ?? 'TBC'}`);
        out.push({
          key: `stage:knockout`,
          kind: 'knockout',
          headline: ties[0].code?.startsWith('QF') ? 'QUARTER-FINALS SET' : 'SEMI-FINALS SET',
          title: 'Knockouts',
          lines: names,
          caption: `🔥 The knockouts are set!\n${names.join('\n')}`,
          speech: `The group stage is over. ${names.join('. ')}.`,
          sfx: 'goal',
        });
      }
    }
    if (next.stage === 'completed') {
      const f = (next.matches ?? []).find(m => m.code === 'F' || m.stage === 'final');
      const champ = f ? teamOf(teams, f.winner_team_id) : null;
      if (champ) {
        out.push({
          key: 'stage:completed',
          kind: 'champions',
          headline: 'CHAMPIONS',
          title: 'Final',
          forTeam: champ,
          home: champ,
          caption: `🏆 ${champ.name} are the champions!`,
          speech: `${champ.name} are the champions!`,
          sfx: 'goal',
        });
      }
    }
  }
  return out;
}

/* ------------------------------------------------------------------ badminton
 * docs/design/BADMINTON.md §4. A poll of a badminton tournament also carries `sport: 'badminton'`,
 * `categories` (extra_settings.badminton.categories: id, name, doubles...) and `name` (the
 * tournament). Entries are teams. Posts: match start (the `kickoff` event), every game won in a
 * multi-game match (`custom` with data.badminton = 'game', data.match false), the result
 * (`full_time`; a match completed without being played live, like a walkover, as text), up next
 * per court, the next round drawn, each category's champion and the tournament completed.
 * Rallies are never posted.
 */

/** Before its time, the next match on a court is announced this early (minutes). */
export const BM_UP_NEXT_LEAD_MIN = 15;

const CODE_RE = /^([A-Za-z0-9]+)-R(\d+)-(\d+)$/;
/** A match's category id: the column, else its code ("MS-R2-3"). */
export const categoryOfMatch = m => m.category ?? CODE_RE.exec(m.code ?? '')?.[1] ?? null;
/** A match's round: the column, else its code. */
export function roundOfMatch(m) {
  if (m.round != null && Number.isFinite(Number(m.round))) return Number(m.round);
  const x = CODE_RE.exec(m.code ?? '');
  return x ? Number(x[2]) : null;
}

/** "Final", "Semi-finals", "Quarter-finals", "Round 2" (src/lib/sport/luckyLoser.ts roundLabel). */
export function roundLabel(round, matches) {
  if (matches <= 1) return 'Final';
  if (matches === 2) return 'Semi-finals';
  if (matches <= 4 && round > 1) return 'Quarter-finals';
  return `Round ${round}`;
}

const categoryInfo = (poll, id) => (poll.categories ?? []).find(c => c.id === id) ?? { id, name: id ?? 'Match', doubles: false };
const roundMatches = (poll, cat, round) => (poll.matches ?? []).filter(m => categoryOfMatch(m) === cat && roundOfMatch(m) === round);
const maxRound = (matches, cat) => Math.max(0, ...(matches ?? []).filter(m => categoryOfMatch(m) === cat).map(m => roundOfMatch(m) ?? 0));
/** Every category of the tournament: the settings' order, then any only seen on a match. */
const categoryIds = poll => [...new Set([...(poll.categories ?? []).map(c => c.id), ...(poll.matches ?? []).map(categoryOfMatch).filter(Boolean)])];

/** "Men's Singles, Semi-finals" for a live or compact match. */
export function bmTitle(m, poll) {
  const cat = categoryInfo(poll, categoryOfMatch(m));
  const round = roundOfMatch(m);
  const size = round != null ? roundMatches(poll, cat.id, round).length : 0;
  const label = round != null && size ? roundLabel(round, size) : round != null ? `Round ${round}` : (STAGE_NAME[m.stage] ?? null);
  return [cat.name, label].filter(Boolean).join(', ');
}

const names = (m, teams) => ({ h: teamOf(teams, m.home_team_id)?.name ?? 'TBC', a: teamOf(teams, m.away_team_id)?.name ?? 'TBC' });
const timeOf = iso => (iso && Number.isFinite(Date.parse(iso)) ? when(iso).time : null);

/** The games as the winner reads them: "21–15, 18–21, 21–19". */
export function gamesText(games, winnerSide) {
  return (games ?? [])
    .filter(g => g.home || g.away)
    .map(g => (winnerSide === 'away' ? `${g.away}–${g.home}` : `${g.home}–${g.away}`))
    .join(', ');
}

/** The side that won a finished match (the rally score, else the winner column, else the games). */
function winnerSide(m) {
  if (m.badminton?.winner === 'home' || m.badminton?.winner === 'away') return m.badminton.winner;
  if (m.winner_team_id && m.winner_team_id === m.home_team_id) return 'home';
  if (m.winner_team_id && m.winner_team_id === m.away_team_id) return 'away';
  return m.home_score > m.away_score ? 'home' : m.away_score > m.home_score ? 'away' : null;
}

/** One post for one event of a live badminton match, or null (rallies; the last game: the result says it). */
export function bmEventAnnouncement(m, e, teams, poll) {
  const { h, a } = names(m, teams);
  const title = bmTitle(m, poll);
  const court = m.venue ?? null;
  const base = { key: `ev:${e.id}`, matchId: m.match_id, title, court, category: categoryOfMatch(m), home: teamOf(teams, m.home_team_id), away: teamOf(teams, m.away_team_id) };
  if (e.kind === 'kickoff') {
    const at = timeOf(e.created_at);
    return { ...base, kind: 'bm_start', caption: `🏸 ${court ? `Now on ${court}` : 'Under way'}: ${h} v ${a} · ${title}${at ? ` · ${at}` : ''}` };
  }
  if (e.kind === 'custom' && e.data?.badminton === 'game') {
    if (e.data.match) return null;
    const side = e.data.winner === 'away' ? 'away' : 'home';
    const who = side === 'home' ? h : a;
    const pts = side === 'home' ? `${e.data.home}–${e.data.away}` : `${e.data.away}–${e.data.home}`;
    const won = (m.badminton?.games ?? []).slice(0, e.data.game).reduce((t, g) => ({ home: t.home + (g.winner === 'home'), away: t.away + (g.winner === 'away') }), { home: 0, away: 0 });
    const lead = e.data.game > 1 ? ` (games ${won.home}–${won.away})` : '';
    return { ...base, kind: 'bm_game', game: e.data.game, caption: `🏸 Game ${e.data.game} to ${who}, ${pts}${lead}: ${h} v ${a} · ${title}${court ? ` · ${court}` : ''}` };
  }
  if (e.kind === 'full_time') {
    const side = winnerSide(m);
    const winner = side === 'home' ? h : side === 'away' ? a : null;
    const loser = side === 'home' ? a : side === 'away' ? h : null;
    const score = gamesText(m.badminton?.games, side);
    const at = timeOf(e.created_at);
    return {
      ...base,
      kind: 'bm_result',
      forTeam: side ? teamOf(teams, side === 'home' ? m.home_team_id : m.away_team_id) : null,
      caption: winner
        ? `✅ ${winner} beat ${loser}${score ? ` ${score}` : ''} · ${title}${court ? ` · ${court}` : ''}${at ? ` · ${at}` : ''}`
        : `✅ Result: ${h} v ${a} · ${title}${court ? ` · ${court}` : ''}`,
    };
  }
  return null;
}

/** "Up next" on a court for one compact match. */
export function bmUpNextAnnouncement(m, teams, poll) {
  const { h, a } = names(m, teams);
  const at = timeOf(m.scheduled_at);
  const where = [m.venue ? `on ${m.venue}` : null, at].filter(Boolean).join(' · ');
  return { key: `next:${m.id}`, kind: 'up_next', matchId: m.id, court: m.venue ?? null, caption: `⏭️ Up next${where ? ` ${where}` : ''}: ${h} v ${a} · ${bmTitle(m, poll)}` };
}

/** A category's round drawn: every tie with its court and time. */
export function bmRoundAnnouncement(poll, teams, cat, round) {
  const info = categoryInfo(poll, cat);
  const ms = roundMatches(poll, cat, round).sort((x, y) => (x.scheduled_at ?? '~').localeCompare(y.scheduled_at ?? '~') || (x.match_number ?? 0) - (y.match_number ?? 0));
  const label = roundLabel(round, ms.length);
  const lines = ms.map(m => {
    const { h, a } = names(m, teams);
    if (!m.away_team_id || !m.home_team_id) return `${m.home_team_id ? h : a}: a bye`;
    const where = [m.venue, timeOf(m.scheduled_at)].filter(Boolean).join(', ');
    return `${h} v ${a}${where ? ` · ${where}` : ''}`;
  });
  return {
    key: `round:${cat}:${round}`,
    kind: 'bm_round',
    category: cat,
    round,
    headline: label.toUpperCase(),
    lines,
    caption: `🎯 ${info.name}: the ${label === 'Final' ? 'Final is' : `${label} are`} set!\n${lines.join('\n')}`,
  };
}

/** The final of a category (its last round: one match between two entries), or null. */
function finalOf(poll, cat) {
  const r = maxRound(poll.matches, cat);
  const ms = r ? roundMatches(poll, cat, r) : [];
  return ms.length === 1 && ms[0].home_team_id && ms[0].away_team_id ? ms[0] : null;
}

/** The champion's team id once the category's final is over, else null. */
export function championOf(poll, cat) {
  const f = finalOf(poll, cat);
  if (!f || f.status !== 'completed') return null;
  return f.winner_team_id ?? (f.home_score > f.away_score ? f.home_team_id : f.away_score > f.home_score ? f.away_team_id : null);
}

export function bmChampionAnnouncement(poll, teams, cat) {
  const info = categoryInfo(poll, cat);
  const champ = teamOf(teams, championOf(poll, cat));
  return { key: `champion:${cat}`, kind: 'bm_champion', category: cat, forTeam: champ, caption: `🏆 ${info.name} champion${info.doubles ? 's' : ''}: ${champ?.name ?? 'TBC'}! 🎉` };
}

export function bmCompletedAnnouncement(poll, teams) {
  const lines = categoryIds(poll).map(c => `${categoryInfo(poll, c).name}: ${teamOf(teams, championOf(poll, c))?.name ?? 'TBC'}`);
  // Text: the big screen's wrap-up is football's Road to the Final; each badminton champion already had its clip.
  return { key: 'stage:completed', kind: 'bm_completed', textOnly: true, lines, caption: `🏁 ${poll.name ? `${poll.name} is` : "That's"} a wrap! The champions:\n${lines.join('\n')}` };
}

const allChampions = poll => {
  const cats = categoryIds(poll);
  return cats.length > 0 && cats.every(c => !!championOf(poll, c));
};

/**
 * What to post for a badminton tournament between two polls (same contract as `announcements`).
 * The round, champion and walkover posts compare the matches of two polls, so they need a real
 * previous poll (none on the first one, or right after a restart).
 */
export function badmintonAnnouncements(prev, next, teams, now = Date.now()) {
  const out = [];
  const live = next.liveMatches ?? [];
  for (const m of live) {
    for (const e of [...(m.events ?? [])].sort(byTime)) {
      const a = bmEventAnnouncement(m, e, teams, next);
      if (a) out.push(a);
    }
  }
  const before = Array.isArray(prev?.matches) ? new Map(prev.matches.map(m => [m.id, m])) : null;
  // A match finished without being played live (a walkover, a result typed in): a text post.
  if (before) {
    const onFeed = new Set(live.map(m => m.match_id));
    for (const m of next.matches ?? []) {
      const was = before.get(m.id);
      if (m.status !== 'completed' || !was || was.status === 'completed' || onFeed.has(m.id) || !m.home_team_id || !m.away_team_id) continue;
      const { h, a } = names(m, teams);
      const side = winnerSide(m);
      out.push({
        key: `result:${m.id}`,
        kind: 'bm_result',
        matchId: m.id,
        court: m.venue ?? null,
        textOnly: true,
        caption: side ? `✅ ${side === 'home' ? h : a} beat ${side === 'home' ? a : h} · ${bmTitle(m, next)}` : `✅ Result: ${h} v ${a} · ${bmTitle(m, next)}`,
      });
    }
  }
  // Up next, per court: the court's next match while nothing is on that court, right after the
  // court's previous match ends, or from BM_UP_NEXT_LEAD_MIN before its time.
  const at = m => Date.parse(m.scheduled_at ?? '') || Infinity;
  const scheduled = (next.matches ?? [])
    .filter(m => m.status === 'scheduled' && m.home_team_id && m.away_team_id && m.venue)
    .sort((x, y) => at(x) - at(y) || (x.match_number ?? 0) - (y.match_number ?? 0));
  for (const court of new Set(scheduled.map(m => m.venue))) {
    const upcoming = scheduled.find(m => m.venue === court);
    const busy = live.some(m => m.venue === court && (m.status === 'live' || m.status === 'half_time'));
    const justEnded = out.some(x => x.kind === 'bm_result' && x.court === court);
    const soon = at(upcoming) - now <= BM_UP_NEXT_LEAD_MIN * 60_000;
    if (!busy && (justEnded || soon)) out.push(bmUpNextAnnouncement(upcoming, teams, next));
  }
  if (before) {
    for (const cat of categoryIds(next)) {
      // The next round drawn: a round of the category that was not there before.
      const r = maxRound(next.matches, cat);
      if (r > maxRound(prev.matches, cat)) out.push(bmRoundAnnouncement(next, teams, cat, r));
      // The category's final just finished.
      if (championOf(next, cat) && !championOf(prev, cat)) out.push(bmChampionAnnouncement(next, teams, cat));
    }
  }
  // Every category has its champion, or the flow says the tournament is over.
  const stageDone = !!prev?.stage && prev.stage !== 'completed' && next.stage === 'completed';
  const allDone = !!before && allChampions(next) && !allChampions(prev);
  if (stageDone || allDone) out.push(bmCompletedAnnouncement(next, teams));
  return out;
}
