-- VAT snapshot for website orders, locked at first import. Website orders are
-- takeaway, so dishes matched to a POS cold-food item are zero-rated. NULL
-- tax_breakdown (all orders imported before this migration) means the whole
-- order is standard-rated, matching how POS history is treated.
ALTER TABLE online_order_inbox ADD COLUMN IF NOT EXISTS tax_breakdown JSONB;
ALTER TABLE online_order_inbox_items ADD COLUMN IF NOT EXISTS vat_class TEXT;
ALTER TABLE online_order_inbox_items ADD COLUMN IF NOT EXISTS vat_rate NUMERIC(8,4);
