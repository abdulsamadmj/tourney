-- ============================================================================
-- Match day: live matches, the referee's clock and events, referee accounts
-- (docs/design/MATCHDAY.md; types in src/lib/matchday/contract.ts, rules in
-- src/lib/matchday/clock.ts and src/lib/matchday/events.ts).
--
-- Safe on a live database with data; does not depend on 0020 (captains as players; 0016 is not needed either).
--   1. matches: nullable / defaulted clock columns (ALTER TABLE ADD COLUMN only). matches.status keeps
--      its 0001 CHECK: a match at half time is status 'live' with live_phase 'break' (changing the
--      CHECK would need a rebuild of a table other tables point at).
--   2. match_events: rebuilt (nothing references it) so event_type takes every MatchEventKind and
--      team_id may be NULL (kick-off, half time, a note). Every existing row is copied as it is;
--      the old columns keep their names and meaning, so older code keeps reading it. Own goals
--      keep the 0001 meaning in the table: team_id is the team of the player who put it in his own
--      net and the goal counts for the other side (the API's MatchEventRecord names the credited team).
--   3. tournament_referees: referee accounts of a tournament (private sign-in links, like captains).
-- ============================================================================

PRAGMA defer_foreign_keys = true;

-- 1. The live clock of a match (src/lib/matchday/contract.ts MatchClock).
-- Period 1/2 halves, 3/4 extra time, 5 the penalty shoot-out.
ALTER TABLE matches ADD COLUMN clock_period INTEGER CHECK (clock_period IS NULL OR clock_period BETWEEN 1 AND 5);
-- 1 while the clock runs.
ALTER TABLE matches ADD COLUMN clock_running INTEGER NOT NULL DEFAULT 0 CHECK (clock_running IN (0, 1));
-- When the current running stretch started (ISO), NULL when stopped.
ALTER TABLE matches ADD COLUMN clock_started_at TEXT;
-- Milliseconds already played in the current period before clock_started_at.
ALTER TABLE matches ADD COLUMN clock_elapsed_ms INTEGER NOT NULL DEFAULT 0 CHECK (clock_elapsed_ms >= 0);
-- Length of the current period in minutes, fixed when the period starts.
ALTER TABLE matches ADD COLUMN clock_period_minutes INTEGER CHECK (clock_period_minutes IS NULL OR clock_period_minutes >= 1);
-- 'playing' in a period, 'break' between periods (half time, before / during extra time), NULL otherwise.
ALTER TABLE matches ADD COLUMN live_phase TEXT CHECK (live_phase IS NULL OR live_phase IN ('playing', 'break'));
-- First kick-off by the referee (started_at, from 0001, is also set by PATCH /status).
ALTER TABLE matches ADD COLUMN live_at TEXT;

CREATE INDEX IF NOT EXISTS idx_matches_status ON matches(tournament_id, status);

-- 2. Match events: every kind, neutral events, period, substitutions, notes, extra data.
CREATE TABLE match_events_v14 (
    id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))),
    match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
    team_id TEXT REFERENCES teams(id) ON DELETE CASCADE,
    player_id TEXT REFERENCES players(id) ON DELETE SET NULL,
    assist_player_id TEXT REFERENCES players(id) ON DELETE SET NULL,
    -- Substitution: player_id goes off, player_in_id comes on.
    player_in_id TEXT REFERENCES players(id) ON DELETE SET NULL,
    event_type TEXT NOT NULL CHECK (event_type IN (
        'kickoff', 'half_time', 'full_time', 'goal', 'own_goal', 'penalty_goal', 'penalty_miss',
        'yellow_card', 'second_yellow', 'red_card', 'substitution', 'save', 'chance', 'woodwork',
        'foul', 'corner', 'offside', 'injury', 'shootout_kick', 'pause', 'resume', 'custom'
    )),
    period INTEGER CHECK (period IS NULL OR period BETWEEN 1 AND 5),
    minute INTEGER NOT NULL DEFAULT 0 CHECK (minute >= 0),
    description TEXT,
    note TEXT,
    -- JSON object: shootout_kick {scored}, stoppage minutes {stoppage}, anything else.
    data TEXT CHECK (data IS NULL OR json_valid(data)),
    created_by TEXT REFERENCES auth_users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT
) STRICT;

INSERT INTO match_events_v14 (id, match_id, team_id, player_id, assist_player_id, event_type, minute, description, created_at)
SELECT id, match_id, team_id, player_id, assist_player_id, event_type, minute, description, created_at FROM match_events;

DROP TABLE match_events;
ALTER TABLE match_events_v14 RENAME TO match_events;

CREATE INDEX IF NOT EXISTS idx_match_events_match ON match_events(match_id, minute);

-- 3. Referees: an account (auth_users + a profiles row of kind 'captain' with no tournament, so it
-- has no captain or organiser rights anywhere) that signs in with a private invite link and may
-- control every match of this tournament. Revoking ends its links and sessions.
CREATE TABLE IF NOT EXISTS tournament_referees (
    tournament_id TEXT NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
    label TEXT NOT NULL CHECK (length(label) BETWEEN 1 AND 60),
    created_by TEXT REFERENCES auth_users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    revoked_at TEXT,
    PRIMARY KEY (tournament_id, user_id)
) STRICT;

CREATE INDEX IF NOT EXISTS idx_tournament_referees_user ON tournament_referees(user_id);
