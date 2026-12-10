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

/** Kick-off time as people read it (the laptop's clock, the venue's time zone): "18:15", "Sat 13 Dec". */
function when(iso) {
  const d = new Date(iso);
  return {
    time: d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false }),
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
