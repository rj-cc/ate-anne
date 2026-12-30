-- Ate Anne schema v4 (v1.3.0): per-kilo goods, exact peso-mode sales, and separate kilo low-stock default.
-- Additive only: existing products default to sell_mode = 'piece' and existing businesses keep low_stock_kilo_default = 0.

ALTER TABLE products
    ADD COLUMN sell_mode TEXT NOT NULL DEFAULT 'piece' CHECK (sell_mode IN ('piece', 'kilo'));

ALTER TABLE sale_items
    ADD COLUMN entered_by_amount INTEGER NOT NULL DEFAULT 0 CHECK (entered_by_amount IN (0, 1));

ALTER TABLE business_settings
    ADD COLUMN low_stock_kilo_default INTEGER NOT NULL DEFAULT 0 CHECK (low_stock_kilo_default >= 0);
