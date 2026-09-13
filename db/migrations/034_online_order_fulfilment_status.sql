ALTER TABLE online_order_inbox
  ADD COLUMN IF NOT EXISTS fulfilment_status TEXT NOT NULL DEFAULT 'new';

ALTER TABLE online_order_inbox
  DROP CONSTRAINT IF EXISTS online_order_inbox_fulfilment_status_check;

ALTER TABLE online_order_inbox
  ADD CONSTRAINT online_order_inbox_fulfilment_status_check
  CHECK (fulfilment_status IN ('new', 'preparing', 'ready', 'collected', 'cancelled'));

CREATE INDEX IF NOT EXISTS online_order_inbox_fulfilment_idx
  ON online_order_inbox(fulfilment_status, updated_at DESC);
