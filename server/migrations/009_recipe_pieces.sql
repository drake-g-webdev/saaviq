-- Prep recipes can have a piece size ("1 patty = 4 oz") so menu items can use them by the piece or by weight
ALTER TABLE recipes ADD COLUMN piece_name TEXT, ADD COLUMN piece_qty NUMERIC(14,4), ADD COLUMN piece_unit TEXT;
