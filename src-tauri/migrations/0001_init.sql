-- Ate Anne schema v1 (PLAN.md section 5.2)
-- Money is integer centavos (PHP 150.50 -> 15050). Quantities are integer pieces.
-- Every business-owned table carries business_id and UNIQUE (business_id, id)
-- so composite foreign keys enforce per-business isolation inside SQLite.

CREATE TABLE businesses (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL CHECK (length(trim(name)) > 0),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
    created_at TEXT NOT NULL,
    archived_at TEXT
);

CREATE TABLE business_settings (
    business_id INTEGER PRIMARY KEY REFERENCES businesses(id),
    currency TEXT NOT NULL DEFAULT 'PHP',
    low_stock_default INTEGER NOT NULL DEFAULT 0 CHECK (low_stock_default >= 0),
    receipt_footer TEXT NOT NULL DEFAULT ''
);

CREATE TABLE app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE categories (
    id INTEGER PRIMARY KEY,
    business_id INTEGER NOT NULL REFERENCES businesses(id),
    name TEXT NOT NULL CHECK (length(trim(name)) > 0),
    UNIQUE (business_id, id),
    UNIQUE (business_id, name)
);

CREATE TABLE accounts (
    id INTEGER PRIMARY KEY,
    business_id INTEGER NOT NULL REFERENCES businesses(id),
    name TEXT NOT NULL CHECK (length(trim(name)) > 0),
    kind TEXT NOT NULL CHECK (kind IN ('cash', 'ewallet', 'bank')),
    balance_centavos INTEGER NOT NULL DEFAULT 0,
    sort_order INTEGER NOT NULL DEFAULT 0,
    archived_at TEXT,
    UNIQUE (business_id, id),
    UNIQUE (business_id, name)
);

CREATE TABLE products (
    id INTEGER PRIMARY KEY,
    business_id INTEGER NOT NULL REFERENCES businesses(id),
    name TEXT NOT NULL CHECK (length(trim(name)) > 0),
    sku TEXT,
    category_id INTEGER,
    unit TEXT,
    default_price_centavos INTEGER NOT NULL DEFAULT 0 CHECK (default_price_centavos >= 0),
    low_stock_threshold INTEGER CHECK (low_stock_threshold IS NULL OR low_stock_threshold >= 0),
    stock_qty INTEGER NOT NULL DEFAULT 0 CHECK (stock_qty >= 0),
    stock_value_centavos INTEGER NOT NULL DEFAULT 0 CHECK (stock_value_centavos >= 0),
    opening_done INTEGER NOT NULL DEFAULT 0 CHECK (opening_done IN (0, 1)),
    notes TEXT,
    archived_at TEXT,
    UNIQUE (business_id, id),
    FOREIGN KEY (business_id, category_id) REFERENCES categories(business_id, id)
);

CREATE INDEX idx_products_biz_archived_name
    ON products(business_id, archived_at, name);

CREATE TABLE stock_ins (
    id INTEGER PRIMARY KEY,
    business_id INTEGER NOT NULL REFERENCES businesses(id),
    account_id INTEGER NOT NULL,
    shipping_centavos INTEGER NOT NULL DEFAULT 0 CHECK (shipping_centavos >= 0),
    lines_total_centavos INTEGER NOT NULL CHECK (lines_total_centavos >= 0),
    total_centavos INTEGER NOT NULL CHECK (total_centavos = lines_total_centavos + shipping_centavos),
    supplier_note TEXT,
    occurred_at TEXT NOT NULL,
    local_date TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'posted' CHECK (status IN ('posted', 'voided')),
    voided_at TEXT,
    void_reason TEXT,
    UNIQUE (business_id, id),
    FOREIGN KEY (business_id, account_id) REFERENCES accounts(business_id, id)
);

CREATE TABLE stock_in_lines (
    id INTEGER PRIMARY KEY,
    business_id INTEGER NOT NULL REFERENCES businesses(id),
    stock_in_id INTEGER NOT NULL,
    product_id INTEGER NOT NULL,
    qty INTEGER NOT NULL CHECK (qty > 0),
    line_amount_centavos INTEGER NOT NULL CHECK (line_amount_centavos >= 0),
    shipping_share_centavos INTEGER NOT NULL DEFAULT 0 CHECK (shipping_share_centavos >= 0),
    landed_cost_centavos INTEGER NOT NULL CHECK (landed_cost_centavos = line_amount_centavos + shipping_share_centavos),
    UNIQUE (business_id, id),
    FOREIGN KEY (business_id, stock_in_id) REFERENCES stock_ins(business_id, id),
    FOREIGN KEY (business_id, product_id) REFERENCES products(business_id, id)
);

CREATE TABLE sales (
    id INTEGER PRIMARY KEY,
    business_id INTEGER NOT NULL REFERENCES businesses(id),
    receipt_no INTEGER NOT NULL,
    subtotal_centavos INTEGER NOT NULL CHECK (subtotal_centavos >= 0),
    discount_centavos INTEGER NOT NULL DEFAULT 0 CHECK (discount_centavos >= 0),
    total_centavos INTEGER NOT NULL CHECK (total_centavos >= 0 AND total_centavos = subtotal_centavos - discount_centavos),
    change_centavos INTEGER NOT NULL DEFAULT 0 CHECK (change_centavos >= 0),
    change_account_id INTEGER,
    note TEXT,
    occurred_at TEXT NOT NULL,
    local_date TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'posted' CHECK (status IN ('posted', 'voided')),
    voided_at TEXT,
    void_reason TEXT,
    UNIQUE (business_id, id),
    UNIQUE (business_id, receipt_no),
    FOREIGN KEY (business_id, change_account_id) REFERENCES accounts(business_id, id)
);

CREATE INDEX idx_sales_biz_local_date ON sales(business_id, local_date);
CREATE INDEX idx_sales_biz_occurred_at ON sales(business_id, occurred_at DESC);

CREATE TABLE sale_items (
    id INTEGER PRIMARY KEY,
    business_id INTEGER NOT NULL REFERENCES businesses(id),
    sale_id INTEGER NOT NULL,
    product_id INTEGER NOT NULL,
    qty INTEGER NOT NULL CHECK (qty > 0),
    unit_price_centavos INTEGER NOT NULL CHECK (unit_price_centavos >= 0),
    line_total_centavos INTEGER NOT NULL CHECK (line_total_centavos >= 0),
    discount_share_centavos INTEGER NOT NULL DEFAULT 0 CHECK (discount_share_centavos >= 0),
    cogs_centavos INTEGER NOT NULL CHECK (cogs_centavos >= 0),
    UNIQUE (business_id, id),
    FOREIGN KEY (business_id, sale_id) REFERENCES sales(business_id, id),
    FOREIGN KEY (business_id, product_id) REFERENCES products(business_id, id)
);

CREATE INDEX idx_sale_items_biz_product ON sale_items(business_id, product_id);

CREATE TABLE sale_payments (
    id INTEGER PRIMARY KEY,
    business_id INTEGER NOT NULL REFERENCES businesses(id),
    sale_id INTEGER NOT NULL,
    account_id INTEGER NOT NULL,
    amount_centavos INTEGER NOT NULL CHECK (amount_centavos > 0),
    UNIQUE (business_id, id),
    UNIQUE (sale_id, account_id),
    FOREIGN KEY (business_id, sale_id) REFERENCES sales(business_id, id),
    FOREIGN KEY (business_id, account_id) REFERENCES accounts(business_id, id)
);

CREATE TABLE transfers (
    id INTEGER PRIMARY KEY,
    business_id INTEGER NOT NULL REFERENCES businesses(id),
    from_account_id INTEGER NOT NULL,
    to_account_id INTEGER NOT NULL,
    amount_centavos INTEGER NOT NULL CHECK (amount_centavos > 0),
    fee_centavos INTEGER NOT NULL DEFAULT 0 CHECK (fee_centavos >= 0),
    note TEXT,
    occurred_at TEXT NOT NULL,
    local_date TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'posted' CHECK (status IN ('posted', 'voided')),
    voided_at TEXT,
    CHECK (from_account_id <> to_account_id),
    UNIQUE (business_id, id),
    FOREIGN KEY (business_id, from_account_id) REFERENCES accounts(business_id, id),
    FOREIGN KEY (business_id, to_account_id) REFERENCES accounts(business_id, id)
);

CREATE TABLE expenses (
    id INTEGER PRIMARY KEY,
    business_id INTEGER NOT NULL REFERENCES businesses(id),
    category TEXT,
    description TEXT,
    amount_centavos INTEGER NOT NULL CHECK (amount_centavos > 0),
    account_id INTEGER NOT NULL,
    source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'transfer_fee')),
    transfer_id INTEGER,
    occurred_at TEXT NOT NULL,
    local_date TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'posted' CHECK (status IN ('posted', 'voided')),
    voided_at TEXT,
    UNIQUE (business_id, id),
    FOREIGN KEY (business_id, account_id) REFERENCES accounts(business_id, id),
    FOREIGN KEY (business_id, transfer_id) REFERENCES transfers(business_id, id)
);

CREATE INDEX idx_expenses_biz_local_date ON expenses(business_id, local_date);

CREATE TABLE owner_entries (
    id INTEGER PRIMARY KEY,
    business_id INTEGER NOT NULL REFERENCES businesses(id),
    direction TEXT NOT NULL CHECK (direction IN ('withdrawal', 'contribution')),
    account_id INTEGER NOT NULL,
    amount_centavos INTEGER NOT NULL CHECK (amount_centavos > 0),
    tag TEXT,
    note TEXT,
    occurred_at TEXT NOT NULL,
    local_date TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'posted' CHECK (status IN ('posted', 'voided')),
    voided_at TEXT,
    UNIQUE (business_id, id),
    FOREIGN KEY (business_id, account_id) REFERENCES accounts(business_id, id)
);

CREATE INDEX idx_owner_entries_biz_tag ON owner_entries(business_id, tag);

CREATE TABLE adjustments (
    id INTEGER PRIMARY KEY,
    business_id INTEGER NOT NULL REFERENCES businesses(id),
    kind TEXT NOT NULL CHECK (kind IN ('stock', 'balance')),
    product_id INTEGER,
    account_id INTEGER,
    counted_qty INTEGER,
    counted_balance_centavos INTEGER,
    reason TEXT NOT NULL CHECK (length(trim(reason)) > 0),
    occurred_at TEXT NOT NULL,
    local_date TEXT NOT NULL,
    UNIQUE (business_id, id),
    FOREIGN KEY (business_id, product_id) REFERENCES products(business_id, id),
    FOREIGN KEY (business_id, account_id) REFERENCES accounts(business_id, id)
);

CREATE TABLE money_entries (
    id INTEGER PRIMARY KEY,
    business_id INTEGER NOT NULL REFERENCES businesses(id),
    account_id INTEGER NOT NULL,
    amount_centavos INTEGER NOT NULL,
    entry_type TEXT NOT NULL CHECK (entry_type IN (
        'opening', 'sale_payment', 'sale_change', 'stock_in',
        'expense', 'owner_withdrawal', 'owner_contribution',
        'transfer_out', 'transfer_in', 'transfer_fee',
        'adjustment', 'reversal'
    )),
    ref_table TEXT,
    ref_id INTEGER,
    reverses_entry_id INTEGER,
    occurred_at TEXT NOT NULL,
    local_date TEXT NOT NULL,
    UNIQUE (business_id, id),
    FOREIGN KEY (business_id, account_id) REFERENCES accounts(business_id, id),
    FOREIGN KEY (business_id, reverses_entry_id) REFERENCES money_entries(business_id, id)
);

CREATE INDEX idx_money_entries_biz_account_time
    ON money_entries(business_id, account_id, occurred_at);
CREATE INDEX idx_money_entries_biz_ref
    ON money_entries(business_id, ref_table, ref_id);
CREATE UNIQUE INDEX idx_money_entries_reverses
    ON money_entries(reverses_entry_id) WHERE reverses_entry_id IS NOT NULL;

CREATE TABLE stock_movements (
    id INTEGER PRIMARY KEY,
    business_id INTEGER NOT NULL REFERENCES businesses(id),
    product_id INTEGER NOT NULL,
    movement_type TEXT NOT NULL CHECK (movement_type IN (
        'opening', 'stock_in', 'sale', 'adjustment_in',
        'adjustment_out', 'damaged_lost', 'reversal'
    )),
    qty_delta INTEGER NOT NULL,
    value_delta_centavos INTEGER NOT NULL,
    qty_before INTEGER NOT NULL,
    qty_after INTEGER NOT NULL,
    value_after_centavos INTEGER NOT NULL,
    ref_table TEXT,
    ref_id INTEGER,
    reverses_movement_id INTEGER,
    note TEXT,
    occurred_at TEXT NOT NULL,
    local_date TEXT NOT NULL,
    UNIQUE (business_id, id),
    FOREIGN KEY (business_id, product_id) REFERENCES products(business_id, id),
    FOREIGN KEY (business_id, reverses_movement_id) REFERENCES stock_movements(business_id, id)
);

CREATE INDEX idx_stock_movements_biz_product_time
    ON stock_movements(business_id, product_id, occurred_at);
CREATE INDEX idx_stock_movements_biz_ref
    ON stock_movements(business_id, ref_table, ref_id);
CREATE UNIQUE INDEX idx_stock_movements_reverses
    ON stock_movements(reverses_movement_id) WHERE reverses_movement_id IS NOT NULL;

CREATE TABLE backup_log (
    id INTEGER PRIMARY KEY,
    created_at TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('backup', 'restore', 'export')),
    file_name TEXT NOT NULL,
    result TEXT NOT NULL
);
