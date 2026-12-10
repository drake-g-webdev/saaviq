-- Automatic package tracking (EasyPost)
ALTER TABLE packages
  ADD COLUMN tracker_id      TEXT,
  ADD COLUMN auto_track      BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN last_event      TEXT,
  ADD COLUMN last_location   TEXT,
  ADD COLUMN last_event_at   TIMESTAMPTZ,
  ADD COLUMN checked_at      TIMESTAMPTZ,
  ADD COLUMN tracking_error  TEXT,
  ADD COLUMN events          JSONB NOT NULL DEFAULT '[]';
