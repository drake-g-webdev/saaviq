-- Serving sizes & what's included, per menu section.
-- Sandwiches: one serving ("Sandwich") whose lines are the chips + packaging every sandwich goes out with.
-- Ice cream: Cup / Cone / Pint / Half pint — each a portion of the flavor's batch plus its container.
CREATE TABLE menu_servings (
  id            SERIAL PRIMARY KEY,
  menu_section  TEXT NOT NULL,
  name          TEXT NOT NULL,
  portion_qty   NUMERIC(14,4),   -- amount of the recipe per serving; NULL = one recipe portion
  portion_unit  TEXT,
  price         NUMERIC(10,2),   -- NULL = use the menu item's own price
  sort_order    INTEGER NOT NULL DEFAULT 0,
  UNIQUE (menu_section, name)
);

CREATE TABLE menu_serving_lines (
  id            SERIAL PRIMARY KEY,
  serving_id    INTEGER NOT NULL REFERENCES menu_servings(id) ON DELETE CASCADE,
  item_id       INTEGER REFERENCES items(id) ON DELETE RESTRICT,
  sub_recipe_id INTEGER REFERENCES recipes(id) ON DELETE RESTRICT,
  qty           NUMERIC(14,4) NOT NULL,
  unit          TEXT NOT NULL,
  sort_order    INTEGER NOT NULL DEFAULT 0,
  CHECK ((item_id IS NULL) <> (sub_recipe_id IS NULL))
);

INSERT INTO menu_servings (menu_section, name, portion_qty, portion_unit, price, sort_order) VALUES
  ('sandwiches',   'Sandwich with chips', NULL, NULL, NULL, 1),
  ('refreshments', 'Cup',                 NULL, NULL, NULL, 1),
  ('ice_cream',    'Cup',                 NULL, NULL, NULL, 1),
  ('ice_cream',    'Cone',                NULL, NULL, NULL, 2),
  ('ice_cream',    'Pint',                16,   'fl_oz', NULL, 3),
  ('ice_cream',    'Half pint (combo)',   8,    'fl_oz', NULL, 4);

-- Ice cream flavors are made in batches measured by volume; start them at "1 qt" until the real yield is entered.
UPDATE recipes SET yield_qty = 1, yield_unit = 'qt'
WHERE menu_section = 'ice_cream' AND NOT EXISTS (SELECT 1 FROM recipe_lines rl WHERE rl.recipe_id = recipes.id);

-- Receipt scanner: Claude's suggestion for a brand-new inventory item when a line matches nothing.
ALTER TABLE receipt_lines
  ADD COLUMN suggested_name      TEXT,
  ADD COLUMN suggested_kind      TEXT,
  ADD COLUMN suggested_category  TEXT,
  ADD COLUMN suggested_base_unit TEXT;
