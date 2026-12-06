-- ============================================================================
-- Funding: a custom WhatsApp message for one donation (e.g. a correction after a misread amount
-- was already acknowledged). When set, GET /api/webhooks/bridge/outbox sends it instead of the
-- standard thank-you; clear thanked_at to queue it. Additive.
-- ============================================================================

ALTER TABLE donations ADD COLUMN thanks_note TEXT CHECK (thanks_note IS NULL OR length(thanks_note) <= 1000);
