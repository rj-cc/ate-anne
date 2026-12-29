use crate::domain::money::Centavos;
use crate::error::{AppError, AppResult};
use rusqlite::{params, Connection};

pub struct NewMoneyEntry<'a> {
    pub business_id: i64,
    pub account_id: i64,
    pub amount_centavos: Centavos,
    pub entry_type: &'a str,
    pub ref_table: Option<&'a str>,
    pub ref_id: Option<i64>,
    pub reverses_entry_id: Option<i64>,
    pub occurred_at: &'a str,
    pub local_date: &'a str,
}

/// Append a money_entries row and update accounts.balance_centavos in the caller's transaction.
pub fn apply_money_entry(conn: &Connection, e: &NewMoneyEntry<'_>) -> AppResult<i64> {
    let changed = conn.execute(
        "UPDATE accounts
         SET balance_centavos = balance_centavos + ?1
         WHERE business_id = ?2 AND id = ?3",
        params![e.amount_centavos, e.business_id, e.account_id],
    )?;
    if changed == 0 {
        return Err(AppError::NotFound(format!(
            "Account {} was not found in this business.",
            e.account_id
        )));
    }

    conn.execute(
        "INSERT INTO money_entries (
            business_id, account_id, amount_centavos, entry_type,
            ref_table, ref_id, reverses_entry_id, occurred_at, local_date
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            e.business_id,
            e.account_id,
            e.amount_centavos,
            e.entry_type,
            e.ref_table,
            e.ref_id,
            e.reverses_entry_id,
            e.occurred_at,
            e.local_date,
        ],
    )?;
    Ok(conn.last_insert_rowid())
}

/// Reverse every original money_entries row for (business_id, ref_table, ref_id).
pub fn reverse_money_entries_for_ref(
    conn: &Connection,
    business_id: i64,
    ref_table: &str,
    ref_id: i64,
    occurred_at: &str,
    local_date: &str,
) -> AppResult<()> {
    let mut stmt = conn.prepare(
        "SELECT id, account_id, amount_centavos
         FROM money_entries
         WHERE business_id = ?1 AND ref_table = ?2 AND ref_id = ?3
           AND reverses_entry_id IS NULL
         ORDER BY id ASC",
    )?;
    let rows = stmt.query_map(params![business_id, ref_table, ref_id], |row| {
        Ok((
            row.get::<_, i64>(0)?,
            row.get::<_, i64>(1)?,
            row.get::<_, i64>(2)?,
        ))
    })?;
    let mut originals = Vec::new();
    for r in rows {
        originals.push(r?);
    }
    drop(stmt);

    for (orig_id, account_id, amount) in originals {
        apply_money_entry(
            conn,
            &NewMoneyEntry {
                business_id,
                account_id,
                amount_centavos: -amount,
                entry_type: "reversal",
                ref_table: Some(ref_table),
                ref_id: Some(ref_id),
                reverses_entry_id: Some(orig_id),
                occurred_at,
                local_date,
            },
        )?;
    }
    Ok(())
}

/// Reverse every original stock_movements row for (business_id, ref_table, ref_id).
pub fn reverse_stock_movements_for_ref(
    conn: &Connection,
    business_id: i64,
    ref_table: &str,
    ref_id: i64,
    reason: &str,
    occurred_at: &str,
    local_date: &str,
) -> AppResult<()> {
    let mut stmt = conn.prepare(
        "SELECT id, product_id, qty_delta, value_delta_centavos
         FROM stock_movements
         WHERE business_id = ?1 AND ref_table = ?2 AND ref_id = ?3
           AND reverses_movement_id IS NULL
         ORDER BY id ASC",
    )?;
    let rows = stmt.query_map(params![business_id, ref_table, ref_id], |row| {
        Ok((
            row.get::<_, i64>(0)?,
            row.get::<_, i64>(1)?,
            row.get::<_, i64>(2)?,
            row.get::<_, i64>(3)?,
        ))
    })?;
    let mut originals = Vec::new();
    for r in rows {
        originals.push(r?);
    }
    drop(stmt);

    for (orig_id, product_id, qty_delta, val_delta) in originals {
        let (cur_qty, cur_val): (i64, i64) = conn.query_row(
            "SELECT stock_qty, stock_value_centavos FROM products WHERE business_id = ?1 AND id = ?2",
            params![business_id, product_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?;
        let rev_qty = -qty_delta;
        let rev_val = -val_delta;
        let next_qty = cur_qty + rev_qty;
        let next_val = cur_val + rev_val;
        if next_qty < 0 || next_val < 0 {
            return Err(AppError::Conflict(
                "Cannot void this record because the stock has already been sold or removed."
                    .into(),
            ));
        }

        conn.execute(
            "UPDATE products
             SET stock_qty = ?1, stock_value_centavos = ?2
             WHERE business_id = ?3 AND id = ?4",
            params![next_qty, next_val, business_id, product_id],
        )?;

        conn.execute(
            "INSERT INTO stock_movements (
                business_id, product_id, movement_type, qty_delta, value_delta_centavos,
                qty_before, qty_after, value_after_centavos,
                ref_table, ref_id, reverses_movement_id, note, occurred_at, local_date
             ) VALUES (?1, ?2, 'reversal', ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
            params![
                business_id,
                product_id,
                rev_qty,
                rev_val,
                cur_qty,
                next_qty,
                next_val,
                ref_table,
                ref_id,
                orig_id,
                reason,
                occurred_at,
                local_date,
            ],
        )?;
    }
    Ok(())
}
