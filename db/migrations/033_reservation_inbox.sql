CREATE TABLE IF NOT EXISTS reservation_inbox (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  external_reservation_id TEXT NOT NULL UNIQUE,
  website_reference TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('confirmed', 'requested', 'declined', 'cancelled', 'completed', 'no_show')),
  reservation_date DATE NOT NULL,
  reservation_time TIME WITHOUT TIME ZONE NOT NULL,
  party_size INTEGER NOT NULL CHECK (party_size BETWEEN 1 AND 50),
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  customer_email TEXT NOT NULL,
  customer_note TEXT,
  customer_locale TEXT,
  website_created_at TIMESTAMPTZ NOT NULL,
  website_updated_at TIMESTAMPTZ NOT NULL,
  source TEXT NOT NULL DEFAULT 'qyltpweb',
  raw_payload JSONB NOT NULL,
  last_synced_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS reservation_inbox_date_time_idx
  ON reservation_inbox(reservation_date, reservation_time);
CREATE INDEX IF NOT EXISTS reservation_inbox_status_idx
  ON reservation_inbox(status, reservation_date, reservation_time);

CREATE TABLE IF NOT EXISTS reservation_sync_state (
  connector_id TEXT PRIMARY KEY,
  last_cursor TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS reservation_pending_acks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reservation_inbox_id UUID NOT NULL REFERENCES reservation_inbox(id) ON DELETE CASCADE,
  connector_id TEXT NOT NULL,
  cursor TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed')),
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (connector_id, cursor)
);

CREATE INDEX IF NOT EXISTS reservation_pending_acks_pending_idx
  ON reservation_pending_acks(connector_id, status, created_at);
