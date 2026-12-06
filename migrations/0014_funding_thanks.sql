-- ============================================================================
-- Funding: thank-you replies through the local WhatsApp listener (tools/wa-listener).
-- When a bridge claim is confirmed, the listener picks it up from GET /api/webhooks/bridge/outbox,
-- sends one WhatsApp reply, and reports it sent (thanked_at). Sent at most once per donation.
-- Additive: older code never reads these columns.
-- ============================================================================

-- The WhatsApp chat the claim came from ('<number>@s.whatsapp.net' or '<id>@lid'): replies go
-- there, so they work when WhatsApp hides the donor's number. Private, like sender.
ALTER TABLE donations ADD COLUMN reply_to TEXT CHECK (reply_to IS NULL OR length(reply_to) <= 100);
ALTER TABLE donations ADD COLUMN thanked_at TEXT;
