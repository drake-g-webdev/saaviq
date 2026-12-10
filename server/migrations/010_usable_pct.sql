-- Usable yield after trim/thaw/peel (e.g. brisket 85%, onions 80%). NULL = 100%.
ALTER TABLE items ADD COLUMN usable_pct NUMERIC(5,2) CHECK (usable_pct > 0 AND usable_pct <= 100);
