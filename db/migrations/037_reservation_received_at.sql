-- First time the POS received each website reservation. Unlike last_synced_at,
-- this is never bumped by a re-sync, so alert catch-up no longer replays
-- historical reservations after a restart, update, or cursor replay.
ALTER TABLE reservation_inbox ADD COLUMN IF NOT EXISTS received_at TIMESTAMPTZ;

UPDATE reservation_inbox
SET received_at = LEAST(website_created_at, last_synced_at)
WHERE received_at IS NULL;

ALTER TABLE reservation_inbox ALTER COLUMN received_at SET DEFAULT now();
ALTER TABLE reservation_inbox ALTER COLUMN received_at SET NOT NULL;

CREATE INDEX IF NOT EXISTS reservation_inbox_received_at_idx ON reservation_inbox(received_at DESC);
