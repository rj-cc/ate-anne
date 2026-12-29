-- Ate Anne schema v2 (v1.1.0). Additive: existing rows keep their values.

-- Opening / initial stock buys that do not take money from any account.
ALTER TABLE stock_ins ADD COLUMN is_opening INTEGER NOT NULL DEFAULT 0 CHECK (is_opening IN (0, 1));

-- Products deleted by the user. Rows with history stay so past sales and reports keep the name.
ALTER TABLE products ADD COLUMN deleted_at TEXT;

-- Credit (utang) sales: customer, optional due date, and later collections.
ALTER TABLE sales ADD COLUMN is_credit INTEGER NOT NULL DEFAULT 0 CHECK (is_credit IN (0, 1));
ALTER TABLE sales ADD COLUMN customer_name TEXT;
ALTER TABLE sales ADD COLUMN due_date TEXT;

CREATE TABLE credit_payments (
    id INTEGER PRIMARY KEY,
    business_id INTEGER NOT NULL REFERENCES businesses(id),
    sale_id INTEGER NOT NULL,
    account_id INTEGER NOT NULL,
    amount_centavos INTEGER NOT NULL CHECK (amount_centavos > 0),
    note TEXT,
    occurred_at TEXT NOT NULL,
    local_date TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'posted' CHECK (status IN ('posted', 'voided')),
    voided_at TEXT,
    void_reason TEXT,
    UNIQUE (business_id, id),
    FOREIGN KEY (business_id, sale_id) REFERENCES sales(business_id, id),
    FOREIGN KEY (business_id, account_id) REFERENCES accounts(business_id, id)
);

CREATE INDEX idx_credit_payments_biz_sale ON credit_payments(business_id, sale_id);

-- Account names are unique only among accounts that are not archived,
-- so the name of an archived account can be used again.
CREATE TABLE accounts_v2 (
    id INTEGER PRIMARY KEY,
    business_id INTEGER NOT NULL REFERENCES businesses(id),
    name TEXT NOT NULL CHECK (length(trim(name)) > 0),
    kind TEXT NOT NULL CHECK (kind IN ('cash', 'ewallet', 'bank')),
    balance_centavos INTEGER NOT NULL DEFAULT 0,
    sort_order INTEGER NOT NULL DEFAULT 0,
    archived_at TEXT,
    UNIQUE (business_id, id)
);
INSERT INTO accounts_v2 (id, business_id, name, kind, balance_centavos, sort_order, archived_at)
    SELECT id, business_id, name, kind, balance_centavos, sort_order, archived_at FROM accounts;
DROP TABLE accounts;
ALTER TABLE accounts_v2 RENAME TO accounts;
CREATE UNIQUE INDEX idx_accounts_active_name ON accounts(business_id, name) WHERE archived_at IS NULL;
