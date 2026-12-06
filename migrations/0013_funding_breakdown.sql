-- ============================================================================
-- Funding: what the goal is made of (src/lib/funding/breakdown.ts). A JSON array of
-- { "label": "Football", "amount_rupees": 6000, "covered_by": null | "Tinkerspace" }.
-- With items, the goal is their sum, and items a sponsor covers count as raised (shown as
-- "Covered by <sponsor>"), so the public page shows what the community still has to fund.
-- Additive: older code never reads it.
-- ============================================================================

ALTER TABLE funding_settings ADD COLUMN breakdown TEXT CHECK (breakdown IS NULL OR json_valid(breakdown));
