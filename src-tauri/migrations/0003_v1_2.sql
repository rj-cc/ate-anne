-- Ate Anne schema v3 (v1.2.0). Additive: existing rows keep their values.

-- Link each credit_payments row to its exact money_entries row so a single collection
-- can be corrected or cancelled without touching the rest of the sale.
ALTER TABLE credit_payments ADD COLUMN money_entry_id INTEGER REFERENCES money_entries(id);

-- Backfill existing v1.1.0 credit_payments rows by exact (business, sale, account, amount, occurred_at).
UPDATE credit_payments
SET money_entry_id = (
    SELECT m.id
    FROM money_entries m
    WHERE m.business_id = credit_payments.business_id
      AND m.ref_table = 'sales'
      AND m.ref_id = credit_payments.sale_id
      AND m.entry_type = 'sale_payment'
      AND m.account_id = credit_payments.account_id
      AND m.amount_centavos = credit_payments.amount_centavos
      AND m.occurred_at = credit_payments.occurred_at
      AND m.reverses_entry_id IS NULL
      AND NOT EXISTS (
          SELECT 1 FROM credit_payments cp2
          WHERE cp2.money_entry_id = m.id
      )
    ORDER BY m.id ASC
    LIMIT 1
)
WHERE money_entry_id IS NULL;

-- Audit links for atomic corrections (original record -> replacement record, or NULL for single-collection cancel).
CREATE TABLE corrections (
    id INTEGER PRIMARY KEY,
    business_id INTEGER NOT NULL REFERENCES businesses(id),
    record_type TEXT NOT NULL CHECK (record_type IN (
        'sale', 'credit_payment', 'stock_in', 'expense', 'transfer', 'owner_entry'
    )),
    original_id INTEGER NOT NULL,
    replacement_id INTEGER,
    reason TEXT,
    request_id TEXT,
    occurred_at TEXT NOT NULL,
    UNIQUE (business_id, id)
);

CREATE INDEX idx_corrections_biz_orig ON corrections(business_id, record_type, original_id);
CREATE INDEX idx_corrections_biz_repl ON corrections(business_id, record_type, replacement_id);
CREATE UNIQUE INDEX idx_corrections_request_id
    ON corrections(business_id, request_id) WHERE request_id IS NOT NULL;
