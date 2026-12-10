-- SaavIQ initial schema

CREATE TABLE users (
  id            SERIAL PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'staff' CHECK (role IN ('owner','manager','staff')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE suppliers (
  id           SERIAL PRIMARY KEY,
  name         TEXT NOT NULL UNIQUE,
  kind         TEXT NOT NULL DEFAULT 'distributor', -- distributor | grocery | online | farm | other
  contact_name TEXT,
  phone        TEXT,
  email        TEXT,
  website      TEXT,
  account_no   TEXT,
  order_days   SMALLINT[] NOT NULL DEFAULT '{}',   -- 0=Sun..6=Sat
  lead_days    SMALLINT,
  min_order    NUMERIC(12,2),
  notes        TEXT,
  active       BOOLEAN NOT NULL DEFAULT true,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Ingredients, packaging and supplies. Prices are always "per base_unit".
CREATE TABLE items (
  id            SERIAL PRIMARY KEY,
  name          TEXT NOT NULL,
  kind          TEXT NOT NULL DEFAULT 'ingredient' CHECK (kind IN ('ingredient','packaging','supply')),
  category      TEXT NOT NULL DEFAULT 'Uncategorized',
  base_unit     TEXT NOT NULL DEFAULT 'each',
  custom_units  JSONB NOT NULL DEFAULT '[]',   -- [{name, qty_in_base}]
  supplier_id   INTEGER REFERENCES suppliers(id) ON DELETE SET NULL,
  supplier_sku  TEXT,
  order_unit    TEXT,                          -- unit used on order lists (e.g. "case")
  par_level     NUMERIC(14,4),                 -- in base units
  on_hand       NUMERIC(14,4) NOT NULL DEFAULT 0,
  storage       TEXT,                          -- walk-in, dry, freezer...
  notes         TEXT,
  active        BOOLEAN NOT NULL DEFAULT true,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (name, kind)
);
CREATE INDEX items_supplier_idx ON items(supplier_id);

-- Every observed price. Current price = most recent row per item.
CREATE TABLE item_prices (
  id             SERIAL PRIMARY KEY,
  item_id        INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  price_per_base NUMERIC(14,6) NOT NULL,
  qty            NUMERIC(14,4),       -- purchased quantity, in `unit`
  unit           TEXT,
  total          NUMERIC(12,2),
  supplier_id    INTEGER REFERENCES suppliers(id) ON DELETE SET NULL,
  source         TEXT NOT NULL CHECK (source IN ('manual','receipt','order')),
  source_id      INTEGER,
  observed_at    DATE NOT NULL DEFAULT CURRENT_DATE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX item_prices_item_idx ON item_prices(item_id, observed_at DESC, id DESC);

CREATE VIEW item_current_price AS
SELECT DISTINCT ON (item_id) item_id, id AS price_id, price_per_base, supplier_id, source, source_id, observed_at
FROM item_prices
ORDER BY item_id, observed_at DESC, id DESC;

-- Recipes: menu items (what we sell) and prep recipes (components, sub-recipes)
CREATE TABLE recipes (
  id           SERIAL PRIMARY KEY,
  name         TEXT NOT NULL UNIQUE,
  kind         TEXT NOT NULL CHECK (kind IN ('menu','prep')),
  menu_section TEXT,                 -- sandwiches | refreshments | ice_cream | combo ...
  description  TEXT,
  tags         TEXT[] NOT NULL DEFAULT '{}',
  menu_price   NUMERIC(10,2),        -- per portion (menu items)
  yield_qty    NUMERIC(14,4) NOT NULL DEFAULT 1,
  yield_unit   TEXT NOT NULL DEFAULT 'each',   -- portions for menu items; qt/lb/each for prep
  instructions TEXT,
  sort_order   INTEGER NOT NULL DEFAULT 0,
  active       BOOLEAN NOT NULL DEFAULT true,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE recipe_lines (
  id            SERIAL PRIMARY KEY,
  recipe_id     INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  item_id       INTEGER REFERENCES items(id) ON DELETE RESTRICT,
  sub_recipe_id INTEGER REFERENCES recipes(id) ON DELETE RESTRICT,
  qty           NUMERIC(14,4) NOT NULL,
  unit          TEXT NOT NULL,
  note          TEXT,
  sort_order    INTEGER NOT NULL DEFAULT 0,
  CHECK ((item_id IS NULL) <> (sub_recipe_id IS NULL)),
  CHECK (sub_recipe_id IS NULL OR sub_recipe_id <> recipe_id)
);
CREATE INDEX recipe_lines_recipe_idx ON recipe_lines(recipe_id);

-- Purchase orders to suppliers
CREATE TABLE orders (
  id            SERIAL PRIMARY KEY,
  supplier_id   INTEGER REFERENCES suppliers(id) ON DELETE SET NULL,
  status        TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','placed','received','cancelled')),
  order_date    DATE NOT NULL DEFAULT CURRENT_DATE,
  expected_date DATE,
  received_at   DATE,
  notes         TEXT,
  created_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE order_lines (
  id           SERIAL PRIMARY KEY,
  order_id     INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  item_id      INTEGER NOT NULL REFERENCES items(id) ON DELETE RESTRICT,
  qty          NUMERIC(14,4) NOT NULL,
  unit         TEXT NOT NULL,
  unit_price   NUMERIC(12,4),        -- price per `unit`
  received_qty NUMERIC(14,4)
);

-- Scanned shopping receipts
CREATE TABLE receipts (
  id           SERIAL PRIMARY KEY,
  supplier_id  INTEGER REFERENCES suppliers(id) ON DELETE SET NULL,
  store_name   TEXT,
  purchased_at DATE,
  subtotal     NUMERIC(12,2),
  tax          NUMERIC(12,2),
  total        NUMERIC(12,2),
  status       TEXT NOT NULL DEFAULT 'scanning' CHECK (status IN ('scanning','review','applied','failed')),
  error        TEXT,
  file_name    TEXT,
  mime_type    TEXT NOT NULL,
  file_data    BYTEA NOT NULL,
  raw_ai       JSONB,
  created_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  applied_at   TIMESTAMPTZ
);

CREATE TABLE receipt_lines (
  id          SERIAL PRIMARY KEY,
  receipt_id  INTEGER NOT NULL REFERENCES receipts(id) ON DELETE CASCADE,
  description TEXT NOT NULL,
  qty         NUMERIC(14,4),
  unit        TEXT,
  line_total  NUMERIC(12,2),
  item_id     INTEGER REFERENCES items(id) ON DELETE SET NULL,
  ai_confidence TEXT,
  add_to_stock BOOLEAN NOT NULL DEFAULT true,
  ignore      BOOLEAN NOT NULL DEFAULT false,
  sort_order  INTEGER NOT NULL DEFAULT 0
);

-- Inbound packages
CREATE TABLE packages (
  id              SERIAL PRIMARY KEY,
  description     TEXT NOT NULL,
  vendor          TEXT,
  carrier         TEXT NOT NULL,
  tracking_number TEXT NOT NULL,
  order_id        INTEGER REFERENCES orders(id) ON DELETE SET NULL,
  status          TEXT NOT NULL DEFAULT 'ordered'
                  CHECK (status IN ('ordered','in_transit','out_for_delivery','delivered','exception')),
  ordered_at      DATE DEFAULT CURRENT_DATE,
  expected_date   DATE,
  delivered_at    DATE,
  cost            NUMERIC(12,2),
  notes           TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Inventory counts (snapshots used for COGS)
CREATE TABLE inventory_counts (
  id          SERIAL PRIMARY KEY,
  counted_at  DATE NOT NULL DEFAULT CURRENT_DATE,
  notes       TEXT,
  total_value NUMERIC(14,2) NOT NULL DEFAULT 0,
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE inventory_count_lines (
  id             SERIAL PRIMARY KEY,
  count_id       INTEGER NOT NULL REFERENCES inventory_counts(id) ON DELETE CASCADE,
  item_id        INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  qty_base       NUMERIC(14,4) NOT NULL,
  price_per_base NUMERIC(14,6),
  value          NUMERIC(14,2)
);

-- Daily sales (Toast import or manual)
CREATE TABLE sales_days (
  business_date DATE PRIMARY KEY,
  gross_sales   NUMERIC(12,2) NOT NULL DEFAULT 0,
  discounts     NUMERIC(12,2) NOT NULL DEFAULT 0,
  net_sales     NUMERIC(12,2) NOT NULL DEFAULT 0,
  tax           NUMERIC(12,2) NOT NULL DEFAULT 0,
  tips          NUMERIC(12,2) NOT NULL DEFAULT 0,
  orders        INTEGER NOT NULL DEFAULT 0,
  guests        INTEGER NOT NULL DEFAULT 0,
  source        TEXT NOT NULL DEFAULT 'manual',
  imported_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Payroll, entered manually per pay period
CREATE TABLE payroll_entries (
  id             SERIAL PRIMARY KEY,
  period_start   DATE NOT NULL,
  period_end     DATE NOT NULL,
  gross_wages    NUMERIC(12,2) NOT NULL DEFAULT 0,
  employer_taxes NUMERIC(12,2) NOT NULL DEFAULT 0,
  benefits       NUMERIC(12,2) NOT NULL DEFAULT 0,
  other          NUMERIC(12,2) NOT NULL DEFAULT 0,
  hours          NUMERIC(10,2),
  notes          TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (period_end >= period_start)
);
