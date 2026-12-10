-- Freight forwarders (Carlile MyConnect etc.): a pasted tracking link, tracked by hand
ALTER TABLE packages ADD COLUMN tracking_link TEXT;
UPDATE packages SET auto_track = false WHERE carrier IN ('Carlile', 'Lynden', 'Alaska Air Cargo');
