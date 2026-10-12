CREATE TABLE IF NOT EXISTS menu_discount_campaigns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name_i18n JSONB NOT NULL,
  discount_rate NUMERIC(5,2) NOT NULL CHECK (discount_rate > 0 AND discount_rate < 10),
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT menu_discount_campaigns_time_check CHECK (ends_at > starts_at)
);

CREATE TABLE IF NOT EXISTS menu_discount_campaign_items (
  campaign_id UUID NOT NULL REFERENCES menu_discount_campaigns(id) ON DELETE CASCADE,
  item_id UUID NOT NULL REFERENCES menu_items(id) ON DELETE CASCADE,
  PRIMARY KEY (campaign_id, item_id)
);

CREATE INDEX IF NOT EXISTS menu_discount_campaigns_schedule_idx
  ON menu_discount_campaigns(enabled, starts_at, ends_at);
CREATE INDEX IF NOT EXISTS menu_discount_campaign_items_item_idx
  ON menu_discount_campaign_items(item_id, campaign_id);

ALTER TABLE order_items
  ADD COLUMN IF NOT EXISTS promotion_id UUID REFERENCES menu_discount_campaigns(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS promotion_name_i18n JSONB,
  ADD COLUMN IF NOT EXISTS promotion_discount_rate NUMERIC(5,2),
  ADD COLUMN IF NOT EXISTS promotion_discount NUMERIC(10,2)
    GENERATED ALWAYS AS (
      CASE WHEN promotion_discount_rate IS NULL THEN 0
      ELSE ROUND(unit_price * quantity * (1 - promotion_discount_rate / 10), 2) END
    ) STORED;

ALTER TABLE orders ADD COLUMN IF NOT EXISTS promotion_discount NUMERIC(10,2) NOT NULL DEFAULT 0;
