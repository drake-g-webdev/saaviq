-- Shipping / freight folded into the true unit cost ("landed cost")

-- Usual shipping for online-ordered items, e.g. about $90 per case
ALTER TABLE items ADD COLUMN ship_cost NUMERIC(12,2), ADD COLUMN ship_unit TEXT;

-- Each price keeps the product price and the shipping paid separately.
-- price_per_base stays the number everything costs with, and now includes shipping.
ALTER TABLE item_prices
  ADD COLUMN product_per_base   NUMERIC(14,6),
  ADD COLUMN qty_base           NUMERIC(16,6),
  ADD COLUMN shipping           NUMERIC(12,2),
  ADD COLUMN shipping_estimated BOOLEAN NOT NULL DEFAULT false;
UPDATE item_prices SET product_per_base = price_per_base,
  qty_base = CASE WHEN price_per_base > 0 AND total IS NOT NULL THEN total / price_per_base END;

ALTER TABLE orders        ADD COLUMN shipping NUMERIC(12,2);
ALTER TABLE order_lines   ADD COLUMN shipping NUMERIC(12,2);
ALTER TABLE receipts      ADD COLUMN shipping NUMERIC(12,2);
ALTER TABLE receipt_lines ADD COLUMN shipping NUMERIC(12,2);

CREATE OR REPLACE VIEW item_current_price AS
SELECT DISTINCT ON (item_id) item_id, id AS price_id, price_per_base, supplier_id, source, source_id, observed_at,
       product_per_base, shipping, qty_base, shipping_estimated
FROM item_prices
ORDER BY item_id, observed_at DESC, id DESC;
