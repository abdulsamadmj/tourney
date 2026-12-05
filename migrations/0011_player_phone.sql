-- ============================================================================
-- Player phone numbers. One nullable column, additive: older code never reads it.
-- Stored normalised by the Worker (src/lib/phone.ts): '+' and 8-15 digits, e.g. '+919876543210'.
-- Private: only the tournament's owner, co-admins and platform admins, and the captain of the
-- player's team, ever get it back (worker/context.ts phoneScope; worker/schema.ts PRIVATE_COLUMNS).
-- ============================================================================

ALTER TABLE players ADD COLUMN phone TEXT CHECK (
    phone IS NULL OR (phone GLOB '+[1-9]*' AND length(phone) BETWEEN 9 AND 16 AND substr(phone, 2) NOT GLOB '*[^0-9]*')
);
