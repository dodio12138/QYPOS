-- UK VAT classes for menu items. Everything defaults to 'standard' (hot food /
-- standard rate) so existing menus, orders and reports are unchanged until an
-- owner explicitly marks cold food as zero-rated for takeaway.
ALTER TABLE menu_categories ADD COLUMN IF NOT EXISTS vat_class TEXT NOT NULL DEFAULT 'standard';
ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS vat_class TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'menu_categories_vat_class_check') THEN
    ALTER TABLE menu_categories ADD CONSTRAINT menu_categories_vat_class_check
      CHECK (vat_class IN ('standard', 'cold_food', 'zero'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'menu_items_vat_class_check') THEN
    ALTER TABLE menu_items ADD CONSTRAINT menu_items_vat_class_check
      CHECK (vat_class IS NULL OR vat_class IN ('standard', 'cold_food', 'zero'));
  END IF;
END $$;

-- Per-line VAT snapshot locked when the item is added. NULL means "use the
-- store's standard tax_rate", which is exactly how every existing line behaves.
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS vat_class TEXT;
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS vat_rate NUMERIC(8,4);

-- Per-rate VAT summary for the order: [{rate, gross, net, tax}]. NULL on
-- historical orders, which keep their single-rate tax/net_sales values.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS tax_breakdown JSONB;
