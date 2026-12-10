-- Packages imported from shipping emails sent to the SaavIQ mailbox
ALTER TABLE packages
  ADD COLUMN source     TEXT NOT NULL DEFAULT 'manual',  -- manual | email
  ADD COLUMN source_ref TEXT;                            -- e.g. vendor order number, to merge repeat emails

CREATE TABLE email_imports (
  id          SERIAL PRIMARY KEY,
  message_id  TEXT UNIQUE,
  from_addr   TEXT,
  subject     TEXT,
  received_at TIMESTAMPTZ,
  result      TEXT NOT NULL,          -- created | updated | skipped | failed
  package_ids INTEGER[] NOT NULL DEFAULT '{}',
  note        TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Amazon's own tracking numbers (TBA…) can't be followed by the tracking service
UPDATE packages SET auto_track = false WHERE carrier = 'Amazon';
