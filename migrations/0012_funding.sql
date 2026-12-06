-- ============================================================================
-- Funding: a public fund page per tournament (/t/<slug>/fund) fed by WhatsApp payment claims that
-- an organiser confirms by hand (worker/routes/funding.ts, docs/cloudflare/FUNDING.md).
--
--   1. A donor pays the tournament's UPI ID and sends the UTR and/or screenshot to the tournament's
--      WhatsApp Business number. The Cloud API webhook creates a 'pending' donation.
--   2. The organiser gets a Telegram message with the screenshot and Confirm / Reject buttons,
--      checks their own bank or UPI app, and taps one (or does it from /admin/funding).
--   3. Only 'confirmed' donations count towards the goal and appear on the public page, with the
--      UTR masked to its last 4 digits. Screenshots and phone numbers are never public.
-- Additive: older code never reads these tables.
-- ============================================================================

CREATE TABLE funding_settings (
    tournament_id TEXT PRIMARY KEY NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
    enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
    -- Whole rupees are enough for a goal; donations keep paise.
    goal_rupees INTEGER NOT NULL DEFAULT 0 CHECK (goal_rupees >= 0),
    -- Shown on the public page with a UPI QR code.
    upi_id TEXT CHECK (upi_id IS NULL OR length(upi_id) <= 100),
    payee_name TEXT CHECK (payee_name IS NULL OR length(payee_name) <= 100),
    -- WhatsApp number donors send proof to, as shown on the page ('+919876543210').
    whatsapp_display TEXT CHECK (whatsapp_display IS NULL OR length(whatsapp_display) <= 20),
    note TEXT CHECK (note IS NULL OR length(note) <= 1000),
    -- Cloud API phone number id the webhook arrives for: maps an incoming message to this tournament.
    wa_phone_number_id TEXT UNIQUE CHECK (wa_phone_number_id IS NULL OR wa_phone_number_id GLOB '[0-9]*'),
    -- Private Telegram chat that gets the claims, linked with /start <tg_link_code>.
    tg_chat_id TEXT,
    tg_link_code TEXT UNIQUE,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE TABLE donations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tournament_id TEXT NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
    -- UPI transaction reference (12 digits). UNIQUE across the platform: a UTR is counted once, ever.
    utr TEXT UNIQUE CHECK (utr IS NULL OR (length(utr) = 12 AND utr NOT GLOB '*[^0-9]*')),
    -- A UTR the donor sent that another claim already holds: shown to the organiser, never counted.
    dup_utr TEXT,
    amount_paise INTEGER CHECK (amount_paise IS NULL OR amount_paise > 0),
    display_name TEXT NOT NULL DEFAULT 'Anonymous' CHECK (length(display_name) <= 60),
    -- Private: the donor's WhatsApp id and the business number it reached (for the thank-you reply).
    sender TEXT NOT NULL,
    phone_number_id TEXT,
    -- Private R2 key under private/ (worker/routes/media.ts never serves that prefix).
    screenshot_key TEXT,
    message TEXT CHECK (message IS NULL OR length(message) <= 1000),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'rejected')),
    decided_by TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    decided_at TEXT
) STRICT;
CREATE INDEX donations_tournament_status ON donations (tournament_id, status, decided_at);
CREATE INDEX donations_sender ON donations (tournament_id, sender, status, created_at);

-- WhatsApp delivers webhooks at least once: message ids seen here are skipped. Cleaned by the daily cron.
CREATE TABLE funding_events (
    id TEXT PRIMARY KEY NOT NULL,
    at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

-- Telegram notification -> donation, so replying to a notification edits that donation.
CREATE TABLE donation_tg_messages (
    chat_id TEXT NOT NULL,
    message_id INTEGER NOT NULL,
    donation_id INTEGER NOT NULL REFERENCES donations(id) ON DELETE CASCADE,
    PRIMARY KEY (chat_id, message_id)
) STRICT;
