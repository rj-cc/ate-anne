use crate::domain::money::Centavos;
use crate::error::{AppError, AppResult, InsufficientFundsDetails};
use crate::storage::business::get_business_settings;
use rusqlite::OptionalExtension;
use rusqlite::{params, Connection};
use serde::Serialize;
use std::collections::BTreeMap;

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
           AND NOT EXISTS (
               SELECT 1 FROM money_entries r
               WHERE r.business_id = money_entries.business_id
                 AND r.reverses_entry_id = money_entries.id
           )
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

pub fn format_money_msg(centavos: i64, currency: &str) -> String {
    let neg = centavos < 0;
    let abs = centavos.abs();
    let whole = abs / 100;
    let frac = abs % 100;
    let s = whole.to_string();
    let mut grouped = String::new();
    for (i, ch) in s.chars().rev().enumerate() {
        if i > 0 && i % 3 == 0 {
            grouped.push(',');
        }
        grouped.push(ch);
    }
    let whole_str: String = grouped.chars().rev().collect();
    let sym = if currency == "PHP" { "₱" } else { currency };
    let sign = if neg { "−" } else { "" };
    format!("{sign}{sym}{whole_str}.{frac:02}")
}

/// Enforce that `account_id` has at least `required_centavos` before an outflow.
/// No-op when `required_centavos <= 0`.
pub fn ensure_sufficient_funds(
    conn: &Connection,
    business_id: i64,
    account_id: i64,
    required_centavos: i64,
) -> AppResult<()> {
    if required_centavos <= 0 {
        return Ok(());
    }
    let row: Option<(String, i64)> = conn
        .query_row(
            "SELECT name, balance_centavos FROM accounts WHERE business_id = ?1 AND id = ?2",
            params![business_id, account_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let (name, available) = row.ok_or_else(|| {
        AppError::NotFound(format!(
            "Account {account_id} was not found in this business."
        ))
    })?;
    if available < required_centavos {
        let shortfall = required_centavos - available;
        let currency = get_business_settings(conn, business_id)
            .map(|s| s.currency)
            .unwrap_or_else(|_| "PHP".into());
        let message = format!(
            "Not enough money in {name}. This needs {}, but {name} has {} ({} short). Add starting money or choose another account.",
            format_money_msg(required_centavos, &currency),
            format_money_msg(available, &currency),
            format_money_msg(shortfall, &currency),
        );
        return Err(AppError::InsufficientFunds {
            message,
            details: InsufficientFundsDetails {
                account_id,
                account_name: name,
                available_centavos: available,
                required_centavos,
                shortfall_centavos: shortfall,
            },
        });
    }
    Ok(())
}

/// Reverse a single money_entries row by its id (used for correcting/cancelling a single credit payment).
pub fn reverse_single_money_entry(
    conn: &Connection,
    business_id: i64,
    entry_id: i64,
    occurred_at: &str,
    local_date: &str,
) -> AppResult<()> {
    let already: i64 = conn.query_row(
        "SELECT COUNT(*) FROM money_entries WHERE business_id = ?1 AND reverses_entry_id = ?2",
        params![business_id, entry_id],
        |r| r.get(0),
    )?;
    if already > 0 {
        return Ok(());
    }
    let row: Option<(i64, i64, Option<String>, Option<i64>)> = conn
        .query_row(
            "SELECT account_id, amount_centavos, ref_table, ref_id
             FROM money_entries
             WHERE business_id = ?1 AND id = ?2",
            params![business_id, entry_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .optional()?;
    let (account_id, amount, ref_table, ref_id) =
        row.ok_or_else(|| AppError::NotFound("Original money entry not found.".into()))?;
    apply_money_entry(
        conn,
        &NewMoneyEntry {
            business_id,
            account_id,
            amount_centavos: -amount,
            entry_type: "reversal",
            ref_table: ref_table.as_deref(),
            ref_id,
            reverses_entry_id: Some(entry_id),
            occurred_at,
            local_date,
        },
    )?;
    Ok(())
}

/// If a reversal or correction leaves a non-zero balance on an archived account,
/// un-archive it (renaming with a suffix if an active account already uses its name)
/// so no money is hidden.
pub fn reactivate_archived_account_if_nonzero(
    conn: &Connection,
    business_id: i64,
    account_id: i64,
) -> AppResult<()> {
    let row: Option<(String, i64, Option<String>)> = conn
        .query_row(
            "SELECT name, balance_centavos, archived_at FROM accounts WHERE business_id = ?1 AND id = ?2",
            params![business_id, account_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    let Some((name, balance, archived_at)) = row else {
        return Ok(());
    };
    if archived_at.is_none() || balance == 0 {
        return Ok(());
    }
    let conflict: i64 = conn.query_row(
        "SELECT COUNT(*) FROM accounts WHERE business_id = ?1 AND name = ?2 AND archived_at IS NULL AND id <> ?3",
        params![business_id, name, account_id],
        |r| r.get(0),
    )?;
    if conflict > 0 {
        let mut suffix = 2;
        let new_name = loop {
            let cand = format!("{name} (restored {suffix})");
            let c: i64 = conn.query_row(
                "SELECT COUNT(*) FROM accounts WHERE business_id = ?1 AND name = ?2 AND archived_at IS NULL",
                params![business_id, cand],
                |r| r.get(0),
            )?;
            if c == 0 {
                break cand;
            }
            suffix += 1;
        };
        conn.execute(
            "UPDATE accounts SET name = ?1, archived_at = NULL WHERE business_id = ?2 AND id = ?3",
            params![new_name, business_id, account_id],
        )?;
    } else {
        conn.execute(
            "UPDATE accounts SET archived_at = NULL WHERE business_id = ?1 AND id = ?2",
            params![business_id, account_id],
        )?;
    }
    Ok(())
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VoidBalanceWarning {
    pub account_id: i64,
    pub account_name: String,
    pub current_balance_centavos: i64,
    pub after_balance_centavos: i64,
}

/// Preview whether voiding a record will push any account below zero (or more negative).
pub fn check_void_balance_impact(
    conn: &Connection,
    business_id: i64,
    ref_table: &str,
    ref_id: i64,
) -> AppResult<Vec<VoidBalanceWarning>> {
    let mut stmt = conn.prepare(
        "SELECT account_id, SUM(amount_centavos)
         FROM money_entries
         WHERE business_id = ?1 AND ref_table = ?2 AND ref_id = ?3
           AND reverses_entry_id IS NULL
           AND NOT EXISTS (
               SELECT 1 FROM money_entries r
               WHERE r.business_id = money_entries.business_id
                 AND r.reverses_entry_id = money_entries.id
           )
         GROUP BY account_id",
    )?;
    let rows = stmt.query_map(params![business_id, ref_table, ref_id], |r| {
        Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?))
    })?;
    let mut deltas: BTreeMap<i64, i64> = BTreeMap::new();
    for r in rows {
        let (aid, amt) = r?;
        *deltas.entry(aid).or_insert(0) -= amt;
    }
    let mut warnings = Vec::new();
    for (aid, delta) in deltas {
        if delta >= 0 {
            continue;
        }
        let (name, cur): (String, i64) = conn.query_row(
            "SELECT name, balance_centavos FROM accounts WHERE business_id = ?1 AND id = ?2",
            params![business_id, aid],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        let after = cur + delta;
        if after < 0 {
            warnings.push(VoidBalanceWarning {
                account_id: aid,
                account_name: name,
                current_balance_centavos: cur,
                after_balance_centavos: after,
            });
        }
    }
    Ok(warnings)
}
