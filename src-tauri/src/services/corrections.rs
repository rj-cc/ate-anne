use crate::domain::costing::{
    allocate_pro_rata, compute_kilo_line_total, remove_weighted_average_cost,
};
use crate::domain::money::Centavos;
use crate::error::{AppError, AppResult, InsufficientFundsDetails};
use crate::services::finance::{
    RecordExpenseInput, RecordOwnerEntryInput, RecordStockInInput, RecordTransferInput,
};
use crate::services::sales::RecordSaleInput;
use crate::storage::business::{find_business, get_business_settings};
use crate::storage::finance::find_stock_in_detail;
use crate::storage::inventory::{find_product, insert_stock_movement, NewStockMovement};
use crate::storage::money::{
    apply_money_entry, format_money_msg, reactivate_archived_account_if_nonzero,
    reverse_money_entries_for_ref, reverse_single_money_entry, reverse_stock_movements_for_ref,
    NewMoneyEntry,
};
use crate::storage::sales::find_sale_header;
use chrono::{Local, Utc};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountDeltaPreview {
    pub account_id: i64,
    pub account_name: String,
    pub before_centavos: Centavos,
    pub after_centavos: Centavos,
    pub delta_centavos: Centavos,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StockDeltaPreview {
    pub product_id: i64,
    pub product_name: String,
    pub sell_mode: String,
    pub before_qty: i64,
    pub after_qty: i64,
    pub delta_qty: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CorrectionResult {
    pub dry_run: bool,
    pub record_type: String,
    pub original_id: i64,
    pub replacement_id: Option<i64>,
    pub replacement_receipt_no: Option<i64>,
    pub account_changes: Vec<AccountDeltaPreview>,
    pub stock_changes: Vec<StockDeltaPreview>,
    pub sale_balance_before: Option<Centavos>,
    pub sale_balance_after: Option<Centavos>,
    pub warnings: Vec<String>,
}

fn validate_non_future_date(d: &str, label: &str) -> AppResult<String> {
    let clean = d.trim().to_string();
    chrono::NaiveDate::parse_from_str(&clean, "%Y-%m-%d")
        .map_err(|_| AppError::Validation(format!("{label} must be a valid date.")))?;
    let today = Local::now().format("%Y-%m-%d").to_string();
    if clean > today {
        return Err(AppError::Validation(format!(
            "{label} cannot be in the future."
        )));
    }
    Ok(clean)
}

fn snapshot_accounts(
    conn: &Connection,
    business_id: i64,
) -> AppResult<BTreeMap<i64, (String, i64)>> {
    let mut stmt =
        conn.prepare("SELECT id, name, balance_centavos FROM accounts WHERE business_id = ?1")?;
    let rows = stmt.query_map(params![business_id], |r| {
        Ok((
            r.get::<_, i64>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, i64>(2)?,
        ))
    })?;
    let mut map = BTreeMap::new();
    for r in rows {
        let (id, name, bal) = r?;
        map.insert(id, (name, bal));
    }
    Ok(map)
}

fn snapshot_products(
    conn: &Connection,
    business_id: i64,
) -> AppResult<BTreeMap<i64, (String, String, i64)>> {
    let mut stmt =
        conn.prepare("SELECT id, name, sell_mode, stock_qty FROM products WHERE business_id = ?1")?;
    let mut map = BTreeMap::new();
    let rows = stmt.query_map(params![business_id], |r| {
        Ok((
            r.get::<_, i64>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, String>(2)?,
            r.get::<_, i64>(3)?,
        ))
    })?;
    for r in rows {
        let (id, name, sell_mode, qty) = r?;
        map.insert(id, (name, sell_mode, qty));
    }
    Ok(map)
}

fn check_final_balances_and_build_deltas(
    conn: &Connection,
    business_id: i64,
    before: &BTreeMap<i64, (String, i64)>,
) -> AppResult<Vec<AccountDeltaPreview>> {
    let after = snapshot_accounts(conn, business_id)?;
    let currency = get_business_settings(conn, business_id)
        .map(|s| s.currency)
        .unwrap_or_else(|_| "PHP".into());
    let mut deltas = Vec::new();
    for (aid, (name, after_bal)) in &after {
        let before_bal = before.get(aid).map(|x| x.1).unwrap_or(0);
        let delta = *after_bal - before_bal;
        if *after_bal < 0 && *after_bal < before_bal {
            let required = -delta;
            let shortfall = -(*after_bal);
            let message = format!(
                "Not enough money in {name}. This correction would leave {name} at {} ({} short). Add capital or choose another account.",
                format_money_msg(*after_bal, &currency),
                format_money_msg(shortfall, &currency),
            );
            return Err(AppError::InsufficientFunds {
                message,
                details: InsufficientFundsDetails {
                    account_id: *aid,
                    account_name: name.clone(),
                    available_centavos: before_bal,
                    required_centavos: required,
                    shortfall_centavos: shortfall,
                },
            });
        }
        if delta != 0 {
            reactivate_archived_account_if_nonzero(conn, business_id, *aid)?;
            deltas.push(AccountDeltaPreview {
                account_id: *aid,
                account_name: name.clone(),
                before_centavos: before_bal,
                after_centavos: *after_bal,
                delta_centavos: delta,
            });
        }
    }
    Ok(deltas)
}

fn build_stock_deltas(
    conn: &Connection,
    business_id: i64,
    before: &BTreeMap<i64, (String, String, i64)>,
) -> AppResult<Vec<StockDeltaPreview>> {
    let after = snapshot_products(conn, business_id)?;
    let mut out = Vec::new();
    for (pid, (name, sell_mode, after_qty)) in &after {
        let before_qty = before.get(pid).map(|x| x.2).unwrap_or(0);
        let delta = *after_qty - before_qty;
        if delta != 0 {
            out.push(StockDeltaPreview {
                product_id: *pid,
                product_name: name.clone(),
                sell_mode: sell_mode.clone(),
                before_qty,
                after_qty: *after_qty,
                delta_qty: delta,
            });
        }
    }
    Ok(out)
}

fn check_request_id(
    conn: &Connection,
    business_id: i64,
    request_id: Option<&str>,
) -> AppResult<Option<(i64, Option<i64>)>> {
    let Some(rid) = request_id.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    conn.query_row(
        "SELECT original_id, replacement_id FROM corrections WHERE business_id = ?1 AND request_id = ?2",
        params![business_id, rid],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )
    .optional()
    .map_err(Into::into)
}

fn ensure_active_biz(conn: &Connection, business_id: i64) -> AppResult<()> {
    let biz = find_business(conn, business_id)?
        .ok_or_else(|| AppError::NotFound("Business not found.".into()))?;
    if biz.status != "active" {
        return Err(AppError::Conflict(
            "Cannot modify an archived business.".into(),
        ));
    }
    Ok(())
}

#[allow(clippy::too_many_arguments)]
fn record_correction_link(
    conn: &Connection,
    business_id: i64,
    record_type: &str,
    original_id: i64,
    replacement_id: Option<i64>,
    reason: Option<&str>,
    request_id: Option<&str>,
    occurred_at: &str,
) -> AppResult<()> {
    let clean_reason = reason.map(str::trim).filter(|s| !s.is_empty());
    let clean_req = request_id.map(str::trim).filter(|s| !s.is_empty());
    conn.execute(
        "INSERT INTO corrections (business_id, record_type, original_id, replacement_id, reason, request_id, occurred_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![
            business_id,
            record_type,
            original_id,
            replacement_id,
            clean_reason,
            clean_req,
            occurred_at,
        ],
    )?;
    Ok(())
}

// =========================================================================
// 1. CORRECT SALE
// =========================================================================

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CorrectSaleInput {
    pub business_id: i64,
    pub sale_id: i64,
    pub replacement: RecordSaleInput,
    pub reason: Option<String>,
    pub request_id: Option<String>,
    #[serde(default)]
    pub dry_run: bool,
}

pub fn correct_sale(conn: &mut Connection, input: CorrectSaleInput) -> AppResult<CorrectionResult> {
    let now = Utc::now().to_rfc3339();
    let today = Local::now().format("%Y-%m-%d").to_string();

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    ensure_active_biz(&tx, input.business_id)?;

    if !input.dry_run {
        if let Some((orig_id, repl_id)) =
            check_request_id(&tx, input.business_id, input.request_id.as_deref())?
        {
            let rno = match repl_id {
                Some(id) => tx
                    .query_row(
                        "SELECT receipt_no FROM sales WHERE business_id = ?1 AND id = ?2",
                        params![input.business_id, id],
                        |r| r.get(0),
                    )
                    .optional()?,
                None => None,
            };
            return Ok(CorrectionResult {
                dry_run: false,
                record_type: "sale".into(),
                original_id: orig_id,
                replacement_id: repl_id,
                replacement_receipt_no: rno,
                account_changes: vec![],
                stock_changes: vec![],
                sale_balance_before: None,
                sale_balance_after: None,
                warnings: vec![],
            });
        }
    }

    let hdr = find_sale_header(&tx, input.business_id, input.sale_id)?
        .ok_or_else(|| AppError::NotFound("Sale not found.".into()))?;
    if hdr.status != "posted" {
        return Err(AppError::Conflict(
            "Only a posted sale can be corrected.".into(),
        ));
    }

    let before_accts = snapshot_accounts(&tx, input.business_id)?;
    let before_prods = snapshot_products(&tx, input.business_id)?;

    // Capture original items (product_id -> (qty, cogs)) so unchanged lines preserve exact COGS
    let mut orig_items: BTreeMap<i64, (i64, i64)> = BTreeMap::new();
    let mut orig_product_ids: BTreeSet<i64> = BTreeSet::new();
    {
        let mut stmt = tx.prepare(
            "SELECT product_id, qty, cogs_centavos FROM sale_items WHERE business_id = ?1 AND sale_id = ?2",
        )?;
        let rows = stmt.query_map(params![input.business_id, input.sale_id], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, i64>(1)?,
                r.get::<_, i64>(2)?,
            ))
        })?;
        for r in rows {
            let (pid, qty, cogs) = r?;
            orig_product_ids.insert(pid);
            orig_items
                .entry(pid)
                .and_modify(|e| {
                    e.0 += qty;
                    e.1 += cogs;
                })
                .or_insert((qty, cogs));
        }
    }

    // Load posted credit_payments to carry over
    struct CarriedCol {
        account_id: i64,
        amount_centavos: i64,
        note: Option<String>,
        occurred_at: String,
        local_date: String,
    }
    let mut carried: Vec<CarriedCol> = Vec::new();
    {
        let mut stmt = tx.prepare(
            "SELECT account_id, amount_centavos, note, occurred_at, local_date
             FROM credit_payments
             WHERE business_id = ?1 AND sale_id = ?2 AND status = 'posted'
             ORDER BY id ASC",
        )?;
        let rows = stmt.query_map(params![input.business_id, input.sale_id], |r| {
            Ok(CarriedCol {
                account_id: r.get(0)?,
                amount_centavos: r.get(1)?,
                note: r.get(2)?,
                occurred_at: r.get(3)?,
                local_date: r.get(4)?,
            })
        })?;
        for r in rows {
            carried.push(r?);
        }
    }
    let carried_total: i64 = carried.iter().map(|c| c.amount_centavos).sum();

    // Original sale remaining balance
    let orig_down: i64 = tx.query_row(
        "SELECT COALESCE(SUM(amount_centavos), 0) FROM sale_payments WHERE business_id = ?1 AND sale_id = ?2",
        params![input.business_id, input.sale_id],
        |r| r.get(0),
    )?;
    let orig_is_credit: bool = tx.query_row(
        "SELECT is_credit FROM sales WHERE business_id = ?1 AND id = ?2",
        params![input.business_id, input.sale_id],
        |r| Ok(r.get::<_, i64>(0)? == 1),
    )?;
    let sale_balance_before = if orig_is_credit {
        Some((hdr.total_centavos - orig_down - carried_total).max(0))
    } else {
        Some(0)
    };

    // Validate replacement sale
    let repl = &input.replacement;
    if repl.items.is_empty() {
        return Err(AppError::Validation(
            "Add at least one product to the corrected sale.".into(),
        ));
    }
    let discount = repl.discount_centavos.unwrap_or(0);
    if discount < 0 {
        return Err(AppError::Validation("Discount cannot be negative.".into()));
    }
    let mut line_totals = Vec::with_capacity(repl.items.len());
    let mut entered_flags = Vec::with_capacity(repl.items.len());
    let mut subtotal: i64 = 0;
    for item in &repl.items {
        if item.qty <= 0 {
            return Err(AppError::Validation(
                "Quantity must be greater than zero.".into(),
            ));
        }
        if item.unit_price_centavos < 0 {
            return Err(AppError::Validation(
                "Unit price cannot be negative.".into(),
            ));
        }
        let prod_mode: String = tx
            .query_row(
                "SELECT sell_mode FROM products WHERE business_id = ?1 AND id = ?2",
                params![input.business_id, item.product_id],
                |r| r.get(0),
            )
            .optional()?
            .ok_or_else(|| AppError::NotFound("One of the products was not found.".into()))?;
        let by_amount = prod_mode == "kilo" && item.entered_by_amount.unwrap_or(false);
        let lt = if prod_mode == "kilo" {
            if by_amount {
                let exact = item.line_total_centavos.ok_or_else(|| {
                    AppError::Validation(
                        "Exact amount is required when selling by peso amount.".into(),
                    )
                })?;
                if exact < 0 {
                    return Err(AppError::Validation(
                        "Line total cannot be negative.".into(),
                    ));
                }
                exact
            } else {
                compute_kilo_line_total(item.qty, item.unit_price_centavos)
            }
        } else {
            item.unit_price_centavos
                .checked_mul(item.qty)
                .ok_or_else(|| AppError::Validation("Line total is too large.".into()))?
        };
        subtotal = subtotal
            .checked_add(lt)
            .ok_or_else(|| AppError::Validation("Sale subtotal is too large.".into()))?;
        line_totals.push(lt);
        entered_flags.push(by_amount);
    }
    if discount > subtotal {
        return Err(AppError::Validation(
            "Discount cannot be larger than the sale subtotal.".into(),
        ));
    }
    let total_due = subtotal - discount;

    let mut pay_by_acct: BTreeMap<i64, i64> = BTreeMap::new();
    for p in &repl.payments {
        if p.amount_centavos < 0 {
            return Err(AppError::Validation(
                "Payment amount cannot be negative.".into(),
            ));
        }
        if p.amount_centavos > 0 {
            *pay_by_acct.entry(p.account_id).or_insert(0) += p.amount_centavos;
        }
    }
    let total_received: i64 = pay_by_acct.values().sum();
    let is_credit = repl.is_credit.unwrap_or(false);
    let customer_name = repl
        .customer_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let due_date = repl
        .due_date
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    if let Some(d) = &due_date {
        chrono::NaiveDate::parse_from_str(d, "%Y-%m-%d")
            .map_err(|_| AppError::Validation("Due date must be a valid date.".into()))?;
    }

    if !carried.is_empty() && !is_credit {
        return Err(AppError::Conflict(
            "This utang sale already has collected payments. Keep it as pending payment, or cancel its collections first.".into(),
        ));
    }
    if is_credit {
        if customer_name.is_none() {
            return Err(AppError::Validation(
                "Enter the customer's name for a sale with pending payment.".into(),
            ));
        }
        if total_received + carried_total > total_due {
            return Err(AppError::Validation(
                "New sale total is less than the down payment plus already collected payments."
                    .into(),
            ));
        }
    } else if total_received < total_due {
        return Err(AppError::Validation(
            "Full payment is required. Received amount is less than the total due.".into(),
        ));
    }

    let change = if is_credit {
        0
    } else {
        total_received - total_due
    };
    let change_account_id = if change > 0 {
        Some(repl.change_account_id.ok_or_else(|| {
            AppError::Validation("Choose which account sends the change (sukli).".into())
        })?)
    } else {
        None
    };

    let sale_date = match repl
        .local_date
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(d) => validate_non_future_date(d, "Sale date")?,
        None => hdr.local_date.clone(),
    };
    for c in &carried {
        if sale_date > c.local_date {
            return Err(AppError::Validation(format!(
                "Sale date ({sale_date}) cannot be after an already collected payment date ({}).",
                c.local_date
            )));
        }
    }

    // Active-account validation for new payment accounts
    for &aid in pay_by_acct.keys() {
        let active: i64 = tx.query_row(
            "SELECT COUNT(*) FROM accounts WHERE business_id = ?1 AND id = ?2 AND archived_at IS NULL",
            params![input.business_id, aid],
            |r| r.get(0),
        )?;
        if active != 1 {
            return Err(AppError::Validation(
                "Choose an active account for the corrected payment.".into(),
            ));
        }
    }
    if let Some(ca_id) = change_account_id {
        let active: i64 = tx.query_row(
            "SELECT COUNT(*) FROM accounts WHERE business_id = ?1 AND id = ?2 AND archived_at IS NULL",
            params![input.business_id, ca_id],
            |r| r.get(0),
        )?;
        if active != 1 {
            return Err(AppError::Validation(
                "Choose an active account for the change (sukli).".into(),
            ));
        }
    }

    // Step A: Void & reverse original sale
    let void_reason = match input
        .reason
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(r) => format!("Corrected: {r}"),
        None => "Corrected".into(),
    };
    tx.execute(
        "UPDATE sales SET status = 'voided', voided_at = ?1, void_reason = ?2
         WHERE business_id = ?3 AND id = ?4",
        params![now, void_reason, input.business_id, input.sale_id],
    )?;
    reverse_stock_movements_for_ref(
        &tx,
        input.business_id,
        "sales",
        input.sale_id,
        &format!("Correct sale #{}", hdr.receipt_no),
        &now,
        &today,
    )?;
    reverse_money_entries_for_ref(&tx, input.business_id, "sales", input.sale_id, &now, &today)?;
    tx.execute(
        "UPDATE credit_payments SET status = 'voided', voided_at = ?1, void_reason = ?2
         WHERE business_id = ?3 AND sale_id = ?4 AND status = 'posted'",
        params![now, void_reason, input.business_id, input.sale_id],
    )?;

    // Step B: Insert replacement sale
    let discount_shares = allocate_pro_rata(&line_totals, discount)?;
    let receipt_no: i64 = tx.query_row(
        "SELECT COALESCE(MAX(receipt_no), 0) + 1 FROM sales WHERE business_id = ?1",
        params![input.business_id],
        |row| row.get(0),
    )?;
    let note = repl
        .note
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let repl_occurred = if sale_date == hdr.local_date {
        hdr.occurred_at.clone()
    } else {
        now.clone()
    };

    tx.execute(
        "INSERT INTO sales (
            business_id, receipt_no, subtotal_centavos, discount_centavos, total_centavos,
            change_centavos, change_account_id, note, occurred_at, local_date, status,
            is_credit, customer_name, due_date
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 'posted', ?11, ?12, ?13)",
        params![
            input.business_id,
            receipt_no,
            subtotal,
            discount,
            total_due,
            change,
            change_account_id,
            note,
            repl_occurred,
            sale_date,
            is_credit as i64,
            if is_credit { customer_name } else { None },
            if is_credit { due_date } else { None },
        ],
    )?;
    let new_sale_id = tx.last_insert_rowid();

    for ((item, &line_total), &disc_share) in repl
        .items
        .iter()
        .zip(line_totals.iter())
        .zip(discount_shares.iter())
    {
        let prod = find_product(&tx, input.business_id, item.product_id)?
            .ok_or_else(|| AppError::NotFound("Product not found in this business.".into()))?;
        // Allow keeping a historical archived/deleted product only if it was already on the original sale
        if prod.archived_at.is_some() && !orig_product_ids.contains(&item.product_id) {
            return Err(AppError::Conflict(format!(
                "'{}' is archived and cannot be added to a sale.",
                prod.name
            )));
        }
        // Preserve original COGS if same product & exact same quantity and available
        let cogs = match orig_items.get(&item.product_id) {
            Some(&(oq, oc))
                if oq == item.qty
                    && prod.stock_qty >= item.qty
                    && prod.stock_value_centavos >= oc =>
            {
                oc
            }
            _ => remove_weighted_average_cost(prod.stock_qty, prod.stock_value_centavos, item.qty)?,
        };
        let next_qty = prod.stock_qty - item.qty;
        let next_val = prod.stock_value_centavos - cogs;
        tx.execute(
            "UPDATE products SET stock_qty = ?1, stock_value_centavos = ?2
             WHERE business_id = ?3 AND id = ?4",
            params![next_qty, next_val, input.business_id, item.product_id],
        )?;
        let by_amt = if prod.sell_mode == "kilo" && item.entered_by_amount.unwrap_or(false) {
            1
        } else {
            0
        };
        tx.execute(
            "INSERT INTO sale_items (
                business_id, sale_id, product_id, qty, unit_price_centavos,
                line_total_centavos, discount_share_centavos, cogs_centavos, entered_by_amount
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                input.business_id,
                new_sale_id,
                item.product_id,
                item.qty,
                item.unit_price_centavos,
                line_total,
                disc_share,
                cogs,
                by_amt,
            ],
        )?;
        insert_stock_movement(
            &tx,
            &NewStockMovement {
                business_id: input.business_id,
                product_id: item.product_id,
                movement_type: "sale",
                qty_delta: -item.qty,
                value_delta_centavos: -cogs,
                qty_before: prod.stock_qty,
                qty_after: next_qty,
                value_after_centavos: next_val,
                ref_table: Some("sales"),
                ref_id: Some(new_sale_id),
                reverses_movement_id: None,
                note: Some(&format!(
                    "Sale #{receipt_no} (corrected from #{})",
                    hdr.receipt_no
                )),
                occurred_at: &repl_occurred,
                local_date: &sale_date,
            },
        )?;
    }

    for (account_id, amount) in pay_by_acct {
        tx.execute(
            "INSERT INTO sale_payments (business_id, sale_id, account_id, amount_centavos)
             VALUES (?1, ?2, ?3, ?4)",
            params![input.business_id, new_sale_id, account_id, amount],
        )?;
        apply_money_entry(
            &tx,
            &NewMoneyEntry {
                business_id: input.business_id,
                account_id,
                amount_centavos: amount,
                entry_type: "sale_payment",
                ref_table: Some("sales"),
                ref_id: Some(new_sale_id),
                reverses_entry_id: None,
                occurred_at: &repl_occurred,
                local_date: &sale_date,
            },
        )?;
    }
    if let Some(ca_id) = change_account_id {
        apply_money_entry(
            &tx,
            &NewMoneyEntry {
                business_id: input.business_id,
                account_id: ca_id,
                amount_centavos: -change,
                entry_type: "sale_change",
                ref_table: Some("sales"),
                ref_id: Some(new_sale_id),
                reverses_entry_id: None,
                occurred_at: &repl_occurred,
                local_date: &sale_date,
            },
        )?;
    }

    // Re-post carried-over credit_payments onto the replacement sale
    for c in &carried {
        let me_id = apply_money_entry(
            &tx,
            &NewMoneyEntry {
                business_id: input.business_id,
                account_id: c.account_id,
                amount_centavos: c.amount_centavos,
                entry_type: "sale_payment",
                ref_table: Some("sales"),
                ref_id: Some(new_sale_id),
                reverses_entry_id: None,
                occurred_at: &c.occurred_at,
                local_date: &c.local_date,
            },
        )?;
        tx.execute(
            "INSERT INTO credit_payments (business_id, sale_id, account_id, amount_centavos, note, occurred_at, local_date, status, money_entry_id)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'posted', ?8)",
            params![
                input.business_id,
                new_sale_id,
                c.account_id,
                c.amount_centavos,
                c.note,
                c.occurred_at,
                c.local_date,
                me_id,
            ],
        )?;
    }

    record_correction_link(
        &tx,
        input.business_id,
        "sale",
        input.sale_id,
        Some(new_sale_id),
        input.reason.as_deref(),
        if input.dry_run {
            None
        } else {
            input.request_id.as_deref()
        },
        &now,
    )?;

    let account_changes =
        check_final_balances_and_build_deltas(&tx, input.business_id, &before_accts)?;
    let stock_changes = build_stock_deltas(&tx, input.business_id, &before_prods)?;
    let sale_balance_after = if is_credit {
        Some((total_due - total_received - carried_total).max(0))
    } else {
        Some(0)
    };

    if !input.dry_run {
        tx.commit()?;
    }

    Ok(CorrectionResult {
        dry_run: input.dry_run,
        record_type: "sale".into(),
        original_id: input.sale_id,
        replacement_id: Some(new_sale_id),
        replacement_receipt_no: Some(receipt_no),
        account_changes,
        stock_changes,
        sale_balance_before,
        sale_balance_after,
        warnings: vec![],
    })
}

// =========================================================================
// 2. CORRECT OR CANCEL ONE CREDIT PAYMENT (UTANG COLLECTION)
// =========================================================================

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CorrectCreditPaymentInput {
    pub business_id: i64,
    pub credit_payment_id: i64,
    #[serde(default)]
    pub cancel_only: bool,
    pub account_id: Option<i64>,
    pub amount_centavos: Option<Centavos>,
    pub note: Option<String>,
    pub local_date: Option<String>,
    pub reason: Option<String>,
    pub request_id: Option<String>,
    #[serde(default)]
    pub dry_run: bool,
}

pub fn correct_credit_payment(
    conn: &mut Connection,
    input: CorrectCreditPaymentInput,
) -> AppResult<CorrectionResult> {
    let now = Utc::now().to_rfc3339();
    let today = Local::now().format("%Y-%m-%d").to_string();

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    ensure_active_biz(&tx, input.business_id)?;

    if !input.dry_run {
        if let Some((orig_id, repl_id)) =
            check_request_id(&tx, input.business_id, input.request_id.as_deref())?
        {
            return Ok(CorrectionResult {
                dry_run: false,
                record_type: "credit_payment".into(),
                original_id: orig_id,
                replacement_id: repl_id,
                replacement_receipt_no: None,
                account_changes: vec![],
                stock_changes: vec![],
                sale_balance_before: None,
                sale_balance_after: None,
                warnings: vec![],
            });
        }
    }

    let cp: Option<(i64, i64, i64, String, String, Option<i64>)> = tx
        .query_row(
            "SELECT sale_id, account_id, amount_centavos, local_date, status, money_entry_id
             FROM credit_payments
             WHERE business_id = ?1 AND id = ?2",
            params![input.business_id, input.credit_payment_id],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                ))
            },
        )
        .optional()?;
    let (sale_id, orig_acct, _orig_amt, orig_date, status, money_entry_id) =
        cp.ok_or_else(|| AppError::NotFound("Collected payment not found.".into()))?;
    if status != "posted" {
        return Err(AppError::Conflict(
            "This collected payment is already voided.".into(),
        ));
    }
    let me_id = money_entry_id.ok_or_else(|| {
        AppError::Conflict(
            "This older collection cannot be edited individually. Correct the whole sale instead."
                .into(),
        )
    })?;

    let (sale_status, sale_date, sale_total): (String, String, i64) = tx.query_row(
        "SELECT status, local_date, total_centavos FROM sales WHERE business_id = ?1 AND id = ?2",
        params![input.business_id, sale_id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;
    if sale_status != "posted" {
        return Err(AppError::Conflict(
            "Cannot modify a collection on a voided sale.".into(),
        ));
    }

    let before_accts = snapshot_accounts(&tx, input.business_id)?;
    let calc_balance = |c: &Connection| -> AppResult<i64> {
        let down: i64 = c.query_row(
            "SELECT COALESCE(SUM(amount_centavos), 0) FROM sale_payments WHERE business_id = ?1 AND sale_id = ?2",
            params![input.business_id, sale_id],
            |r| r.get(0),
        )?;
        let cols: i64 = c.query_row(
            "SELECT COALESCE(SUM(amount_centavos), 0) FROM credit_payments WHERE business_id = ?1 AND sale_id = ?2 AND status = 'posted'",
            params![input.business_id, sale_id],
            |r| r.get(0),
        )?;
        Ok((sale_total - down - cols).max(0))
    };
    let bal_before = calc_balance(&tx)?;

    // Reverse original collection
    let void_reason = if input.cancel_only {
        input
            .reason
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("Cancelled collection")
            .to_string()
    } else {
        match input
            .reason
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            Some(r) => format!("Corrected: {r}"),
            None => "Corrected".into(),
        }
    };
    tx.execute(
        "UPDATE credit_payments SET status = 'voided', voided_at = ?1, void_reason = ?2
         WHERE business_id = ?3 AND id = ?4",
        params![now, void_reason, input.business_id, input.credit_payment_id],
    )?;
    reverse_single_money_entry(&tx, input.business_id, me_id, &now, &today)?;

    let replacement_id = if input.cancel_only {
        None
    } else {
        let new_amt = input
            .amount_centavos
            .ok_or_else(|| AppError::Validation("Enter the corrected payment amount.".into()))?;
        if new_amt <= 0 {
            return Err(AppError::Validation(
                "Payment amount must be greater than zero.".into(),
            ));
        }
        let new_acct = input.account_id.unwrap_or(orig_acct);
        let active: i64 = tx.query_row(
            "SELECT COUNT(*) FROM accounts WHERE business_id = ?1 AND id = ?2 AND archived_at IS NULL",
            params![input.business_id, new_acct],
            |r| r.get(0),
        )?;
        if active != 1 {
            return Err(AppError::Validation(
                "That account is not available. Choose an active account.".into(),
            ));
        }
        let new_date = match input
            .local_date
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            Some(d) => validate_non_future_date(d, "Payment date")?,
            None => orig_date,
        };
        if new_date < sale_date {
            return Err(AppError::Validation(
                "The payment date cannot be before the sale date.".into(),
            ));
        }
        let available_to_pay = calc_balance(&tx)?;
        if new_amt > available_to_pay {
            let currency = get_business_settings(&tx, input.business_id)
                .map(|s| s.currency)
                .unwrap_or_else(|_| "PHP".into());
            return Err(AppError::Validation(format!(
                "The payment is more than the remaining balance of {}.",
                format_money_msg(available_to_pay, &currency)
            )));
        }
        let new_note = input
            .note
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        let new_me = apply_money_entry(
            &tx,
            &NewMoneyEntry {
                business_id: input.business_id,
                account_id: new_acct,
                amount_centavos: new_amt,
                entry_type: "sale_payment",
                ref_table: Some("sales"),
                ref_id: Some(sale_id),
                reverses_entry_id: None,
                occurred_at: &now,
                local_date: &new_date,
            },
        )?;
        tx.execute(
            "INSERT INTO credit_payments (business_id, sale_id, account_id, amount_centavos, note, occurred_at, local_date, status, money_entry_id)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'posted', ?8)",
            params![
                input.business_id,
                sale_id,
                new_acct,
                new_amt,
                new_note,
                now,
                new_date,
                new_me,
            ],
        )?;
        Some(tx.last_insert_rowid())
    };

    record_correction_link(
        &tx,
        input.business_id,
        "credit_payment",
        input.credit_payment_id,
        replacement_id,
        input.reason.as_deref(),
        if input.dry_run {
            None
        } else {
            input.request_id.as_deref()
        },
        &now,
    )?;

    let bal_after = calc_balance(&tx)?;
    let account_changes =
        check_final_balances_and_build_deltas(&tx, input.business_id, &before_accts)?;

    if !input.dry_run {
        tx.commit()?;
    }

    Ok(CorrectionResult {
        dry_run: input.dry_run,
        record_type: "credit_payment".into(),
        original_id: input.credit_payment_id,
        replacement_id,
        replacement_receipt_no: None,
        account_changes,
        stock_changes: vec![],
        sale_balance_before: Some(bal_before),
        sale_balance_after: Some(bal_after),
        warnings: vec![],
    })
}

// =========================================================================
// 3. CORRECT STOCK IN
// =========================================================================

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CorrectStockInInput {
    pub business_id: i64,
    pub stock_in_id: i64,
    pub replacement: RecordStockInInput,
    pub reason: Option<String>,
    pub request_id: Option<String>,
    #[serde(default)]
    pub dry_run: bool,
}

pub fn correct_stock_in(
    conn: &mut Connection,
    input: CorrectStockInInput,
) -> AppResult<CorrectionResult> {
    let now = Utc::now().to_rfc3339();
    let today = Local::now().format("%Y-%m-%d").to_string();

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    ensure_active_biz(&tx, input.business_id)?;

    if !input.dry_run {
        if let Some((orig_id, repl_id)) =
            check_request_id(&tx, input.business_id, input.request_id.as_deref())?
        {
            return Ok(CorrectionResult {
                dry_run: false,
                record_type: "stock_in".into(),
                original_id: orig_id,
                replacement_id: repl_id,
                replacement_receipt_no: None,
                account_changes: vec![],
                stock_changes: vec![],
                sale_balance_before: None,
                sale_balance_after: None,
                warnings: vec![],
            });
        }
    }

    let orig = find_stock_in_detail(&tx, input.business_id, input.stock_in_id)?
        .ok_or_else(|| AppError::NotFound("Stock buy not found.".into()))?;
    if orig.status != "posted" {
        return Err(AppError::Conflict(
            "Only a posted stock buy can be corrected.".into(),
        ));
    }

    let repl = &input.replacement;
    if repl.lines.is_empty() {
        return Err(AppError::Validation(
            "Add at least one product line.".into(),
        ));
    }
    let shipping = repl.shipping_centavos.unwrap_or(0);
    if shipping < 0 {
        return Err(AppError::Validation(
            "Shipping fee cannot be negative.".into(),
        ));
    }
    let mut lines_total: i64 = 0;
    let mut weights = Vec::with_capacity(repl.lines.len());
    for l in &repl.lines {
        if l.qty <= 0 {
            return Err(AppError::Validation("Quantity must be at least 1.".into()));
        }
        if l.line_amount_centavos < 0 {
            return Err(AppError::Validation("Line cost cannot be negative.".into()));
        }
        lines_total = lines_total
            .checked_add(l.line_amount_centavos)
            .ok_or_else(|| AppError::Validation("Stock in total is too large.".into()))?;
        weights.push(l.line_amount_centavos);
    }
    let grand_total = lines_total
        .checked_add(shipping)
        .ok_or_else(|| AppError::Validation("Stock in total is too large.".into()))?;
    let shipping_shares = allocate_pro_rata(&weights, shipping)?;

    let is_opening = repl.is_opening.unwrap_or(false);
    let local_date = match repl
        .local_date
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(d) => validate_non_future_date(d, "Stock in date")?,
        None => orig.local_date.clone(),
    };
    let supplier_note = repl
        .supplier_note
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let account_id: i64 = if is_opening {
        match repl.account_id {
            Some(id) => id,
            None => orig.account_id,
        }
    } else {
        let aid = repl.account_id.ok_or_else(|| {
            AppError::Validation("Choose which account paid for this stock.".into())
        })?;
        let active: i64 = tx.query_row(
            "SELECT COUNT(*) FROM accounts WHERE business_id = ?1 AND id = ?2 AND archived_at IS NULL",
            params![input.business_id, aid],
            |r| r.get(0),
        )?;
        if active != 1 {
            return Err(AppError::Validation(
                "That account is not available. Choose an active account.".into(),
            ));
        }
        aid
    };

    let before_accts = snapshot_accounts(&tx, input.business_id)?;
    let before_prods = snapshot_products(&tx, input.business_id)?;

    // Check if stock lines are identical (metadata/payment-only correction)
    let mut orig_map: BTreeMap<i64, (i64, i64)> = BTreeMap::new();
    for l in &orig.lines {
        orig_map
            .entry(l.product_id)
            .and_modify(|e| {
                e.0 += l.qty;
                e.1 += l.landed_cost_centavos;
            })
            .or_insert((l.qty, l.landed_cost_centavos));
    }
    let mut new_map: BTreeMap<i64, (i64, i64)> = BTreeMap::new();
    for (l, &sh) in repl.lines.iter().zip(shipping_shares.iter()) {
        let landed = l.line_amount_centavos + sh;
        new_map
            .entry(l.product_id)
            .and_modify(|e| {
                e.0 += l.qty;
                e.1 += landed;
            })
            .or_insert((l.qty, landed));
    }
    let stock_unchanged = orig_map == new_map;

    let void_reason = match input
        .reason
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(r) => format!("Corrected: {r}"),
        None => "Corrected".into(),
    };
    tx.execute(
        "UPDATE stock_ins SET status = 'voided', voided_at = ?1, void_reason = ?2
         WHERE business_id = ?3 AND id = ?4",
        params![now, void_reason, input.business_id, input.stock_in_id],
    )?;
    reverse_money_entries_for_ref(
        &tx,
        input.business_id,
        "stock_ins",
        input.stock_in_id,
        &now,
        &today,
    )?;

    tx.execute(
        "INSERT INTO stock_ins (
            business_id, account_id, shipping_centavos, lines_total_centavos, total_centavos,
            supplier_note, occurred_at, local_date, status, is_opening
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'posted', ?9)",
        params![
            input.business_id,
            account_id,
            shipping,
            lines_total,
            grand_total,
            supplier_note,
            now,
            local_date,
            is_opening as i64,
        ],
    )?;
    let new_stock_in_id = tx.last_insert_rowid();

    for (line, &ship_share) in repl.lines.iter().zip(shipping_shares.iter()) {
        let prod = find_product(&tx, input.business_id, line.product_id)?
            .ok_or_else(|| AppError::NotFound("Product not found in this business.".into()))?;
        if prod.archived_at.is_some() && !orig_map.contains_key(&line.product_id) {
            return Err(AppError::Conflict(format!(
                "'{}' is archived and cannot be added.",
                prod.name
            )));
        }
        let landed = line.line_amount_centavos + ship_share;
        tx.execute(
            "INSERT INTO stock_in_lines (
                business_id, stock_in_id, product_id, qty,
                line_amount_centavos, shipping_share_centavos, landed_cost_centavos
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                input.business_id,
                new_stock_in_id,
                line.product_id,
                line.qty,
                line.line_amount_centavos,
                ship_share,
                landed,
            ],
        )?;
    }

    if !stock_unchanged {
        // Try full reversal first; if some stock was already sold, apply safe net delta when unit cost is unchanged
        let mut can_full_reverse = true;
        for (&pid, &(oq, ov)) in &orig_map {
            let prod = find_product(&tx, input.business_id, pid)?
                .ok_or_else(|| AppError::NotFound("Product not found.".into()))?;
            if prod.stock_qty < oq || prod.stock_value_centavos < ov {
                can_full_reverse = false;
                break;
            }
        }
        if can_full_reverse {
            reverse_stock_movements_for_ref(
                &tx,
                input.business_id,
                "stock_ins",
                input.stock_in_id,
                &format!("Correct stock buy #{}", input.stock_in_id),
                &now,
                &today,
            )?;
            let mv_note = if is_opening {
                "Opening stock (corrected)"
            } else {
                supplier_note.as_deref().unwrap_or("Stock buy (corrected)")
            };
            for (line, &ship_share) in repl.lines.iter().zip(shipping_shares.iter()) {
                let prod = find_product(&tx, input.business_id, line.product_id)?
                    .ok_or_else(|| AppError::NotFound("Product not found.".into()))?;
                let landed = line.line_amount_centavos + ship_share;
                let next_qty = prod.stock_qty + line.qty;
                let next_val = prod.stock_value_centavos + landed;
                tx.execute(
                    "UPDATE products SET stock_qty = ?1, stock_value_centavos = ?2, opening_done = 1
                     WHERE business_id = ?3 AND id = ?4",
                    params![next_qty, next_val, input.business_id, line.product_id],
                )?;
                insert_stock_movement(
                    &tx,
                    &NewStockMovement {
                        business_id: input.business_id,
                        product_id: line.product_id,
                        movement_type: "stock_in",
                        qty_delta: line.qty,
                        value_delta_centavos: landed,
                        qty_before: prod.stock_qty,
                        qty_after: next_qty,
                        value_after_centavos: next_val,
                        ref_table: Some("stock_ins"),
                        ref_id: Some(new_stock_in_id),
                        reverses_movement_id: None,
                        note: Some(mv_note),
                        occurred_at: &now,
                        local_date: &local_date,
                    },
                )?;
            }
        } else {
            // Partial-sold fallback: only allow when unit cost didn't change on already-sold products and net qty/val stays >= 0
            let all_pids: BTreeSet<i64> = orig_map.keys().chain(new_map.keys()).copied().collect();
            for pid in all_pids {
                let (oq, ov) = orig_map.get(&pid).copied().unwrap_or((0, 0));
                let (nq, nv) = new_map.get(&pid).copied().unwrap_or((0, 0));
                let dq = nq - oq;
                let dv = nv - ov;
                if dq == 0 && dv == 0 {
                    continue;
                }
                let prod = find_product(&tx, input.business_id, pid)?
                    .ok_or_else(|| AppError::NotFound("Product not found.".into()))?;
                // Check unit cost change when stock was already sold (cur_qty < oq)
                if oq > 0 && prod.stock_qty < oq {
                    let cost_changed = if nq == 0 {
                        true
                    } else {
                        (ov as i128) * (nq as i128) != (nv as i128) * (oq as i128)
                    };
                    if cost_changed {
                        return Err(AppError::Conflict(
                            "Some of this stock was already sold. Use Adjust stock to fix what remains.".into(),
                        ));
                    }
                }
                let next_qty = prod.stock_qty + dq;
                let next_val = prod.stock_value_centavos + dv;
                if next_qty < 0 || next_val < 0 {
                    return Err(AppError::Conflict(
                        "Some of this stock was already sold. Use Adjust stock to fix what remains.".into(),
                    ));
                }
                tx.execute(
                    "UPDATE products SET stock_qty = ?1, stock_value_centavos = ?2, opening_done = 1
                     WHERE business_id = ?3 AND id = ?4",
                    params![next_qty, next_val, input.business_id, pid],
                )?;
                insert_stock_movement(
                    &tx,
                    &NewStockMovement {
                        business_id: input.business_id,
                        product_id: pid,
                        movement_type: if dq >= 0 {
                            "adjustment_in"
                        } else {
                            "adjustment_out"
                        },
                        qty_delta: dq,
                        value_delta_centavos: dv,
                        qty_before: prod.stock_qty,
                        qty_after: next_qty,
                        value_after_centavos: next_val,
                        ref_table: Some("stock_ins"),
                        ref_id: Some(new_stock_in_id),
                        reverses_movement_id: None,
                        note: Some("Corrected stock buy (net adjustment)"),
                        occurred_at: &now,
                        local_date: &local_date,
                    },
                )?;
            }
        }
    }

    if grand_total > 0 && !is_opening {
        apply_money_entry(
            &tx,
            &NewMoneyEntry {
                business_id: input.business_id,
                account_id,
                amount_centavos: -grand_total,
                entry_type: "stock_in",
                ref_table: Some("stock_ins"),
                ref_id: Some(new_stock_in_id),
                reverses_entry_id: None,
                occurred_at: &now,
                local_date: &local_date,
            },
        )?;
    }

    record_correction_link(
        &tx,
        input.business_id,
        "stock_in",
        input.stock_in_id,
        Some(new_stock_in_id),
        input.reason.as_deref(),
        if input.dry_run {
            None
        } else {
            input.request_id.as_deref()
        },
        &now,
    )?;

    let account_changes =
        check_final_balances_and_build_deltas(&tx, input.business_id, &before_accts)?;
    let stock_changes = build_stock_deltas(&tx, input.business_id, &before_prods)?;

    if !input.dry_run {
        tx.commit()?;
    }

    Ok(CorrectionResult {
        dry_run: input.dry_run,
        record_type: "stock_in".into(),
        original_id: input.stock_in_id,
        replacement_id: Some(new_stock_in_id),
        replacement_receipt_no: None,
        account_changes,
        stock_changes,
        sale_balance_before: None,
        sale_balance_after: None,
        warnings: vec![],
    })
}

// =========================================================================
// 4. CORRECT EXPENSE
// =========================================================================

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CorrectExpenseInput {
    pub business_id: i64,
    pub expense_id: i64,
    pub replacement: RecordExpenseInput,
    pub reason: Option<String>,
    pub request_id: Option<String>,
    #[serde(default)]
    pub dry_run: bool,
}

pub fn correct_expense(
    conn: &mut Connection,
    input: CorrectExpenseInput,
) -> AppResult<CorrectionResult> {
    let now = Utc::now().to_rfc3339();
    let today = Local::now().format("%Y-%m-%d").to_string();

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    ensure_active_biz(&tx, input.business_id)?;

    if !input.dry_run {
        if let Some((orig_id, repl_id)) =
            check_request_id(&tx, input.business_id, input.request_id.as_deref())?
        {
            return Ok(CorrectionResult {
                dry_run: false,
                record_type: "expense".into(),
                original_id: orig_id,
                replacement_id: repl_id,
                replacement_receipt_no: None,
                account_changes: vec![],
                stock_changes: vec![],
                sale_balance_before: None,
                sale_balance_after: None,
                warnings: vec![],
            });
        }
    }

    let row: Option<(String, String, String)> = tx
        .query_row(
            "SELECT status, source, local_date FROM expenses WHERE business_id = ?1 AND id = ?2",
            params![input.business_id, input.expense_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    let (status, source, orig_date) =
        row.ok_or_else(|| AppError::NotFound("Expense not found.".into()))?;
    if source == "transfer_fee" {
        return Err(AppError::Conflict(
            "Correct the transfer in Cash and Bank to change its transfer fee.".into(),
        ));
    }
    if status != "posted" {
        return Err(AppError::Conflict(
            "Only a posted expense can be corrected.".into(),
        ));
    }

    let repl = &input.replacement;
    let category = repl.category.trim().to_string();
    if category.is_empty() {
        return Err(AppError::Validation(
            "Choose or enter an expense category.".into(),
        ));
    }
    if repl.amount_centavos <= 0 {
        return Err(AppError::Validation(
            "Expense amount must be greater than zero.".into(),
        ));
    }
    let active: i64 = tx.query_row(
        "SELECT COUNT(*) FROM accounts WHERE business_id = ?1 AND id = ?2 AND archived_at IS NULL",
        params![input.business_id, repl.account_id],
        |r| r.get(0),
    )?;
    if active != 1 {
        return Err(AppError::Validation("Choose an active account.".into()));
    }
    let local_date = match repl
        .local_date
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(d) => validate_non_future_date(d, "Expense date")?,
        None => orig_date,
    };
    let desc = repl
        .description
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let before_accts = snapshot_accounts(&tx, input.business_id)?;

    tx.execute(
        "UPDATE expenses SET status = 'voided', voided_at = ?1 WHERE business_id = ?2 AND id = ?3",
        params![now, input.business_id, input.expense_id],
    )?;
    reverse_money_entries_for_ref(
        &tx,
        input.business_id,
        "expenses",
        input.expense_id,
        &now,
        &today,
    )?;

    tx.execute(
        "INSERT INTO expenses (
            business_id, category, description, amount_centavos, account_id,
            source, occurred_at, local_date, status
         ) VALUES (?1, ?2, ?3, ?4, ?5, 'manual', ?6, ?7, 'posted')",
        params![
            input.business_id,
            category,
            desc,
            repl.amount_centavos,
            repl.account_id,
            now,
            local_date,
        ],
    )?;
    let new_id = tx.last_insert_rowid();
    apply_money_entry(
        &tx,
        &NewMoneyEntry {
            business_id: input.business_id,
            account_id: repl.account_id,
            amount_centavos: -repl.amount_centavos,
            entry_type: "expense",
            ref_table: Some("expenses"),
            ref_id: Some(new_id),
            reverses_entry_id: None,
            occurred_at: &now,
            local_date: &local_date,
        },
    )?;

    record_correction_link(
        &tx,
        input.business_id,
        "expense",
        input.expense_id,
        Some(new_id),
        input.reason.as_deref(),
        if input.dry_run {
            None
        } else {
            input.request_id.as_deref()
        },
        &now,
    )?;

    let account_changes =
        check_final_balances_and_build_deltas(&tx, input.business_id, &before_accts)?;
    if !input.dry_run {
        tx.commit()?;
    }

    Ok(CorrectionResult {
        dry_run: input.dry_run,
        record_type: "expense".into(),
        original_id: input.expense_id,
        replacement_id: Some(new_id),
        replacement_receipt_no: None,
        account_changes,
        stock_changes: vec![],
        sale_balance_before: None,
        sale_balance_after: None,
        warnings: vec![],
    })
}

// =========================================================================
// 5. CORRECT TRANSFER
// =========================================================================

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CorrectTransferInput {
    pub business_id: i64,
    pub transfer_id: i64,
    pub replacement: RecordTransferInput,
    pub reason: Option<String>,
    pub request_id: Option<String>,
    #[serde(default)]
    pub dry_run: bool,
}

pub fn correct_transfer(
    conn: &mut Connection,
    input: CorrectTransferInput,
) -> AppResult<CorrectionResult> {
    let now = Utc::now().to_rfc3339();
    let today = Local::now().format("%Y-%m-%d").to_string();

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    ensure_active_biz(&tx, input.business_id)?;

    if !input.dry_run {
        if let Some((orig_id, repl_id)) =
            check_request_id(&tx, input.business_id, input.request_id.as_deref())?
        {
            return Ok(CorrectionResult {
                dry_run: false,
                record_type: "transfer".into(),
                original_id: orig_id,
                replacement_id: repl_id,
                replacement_receipt_no: None,
                account_changes: vec![],
                stock_changes: vec![],
                sale_balance_before: None,
                sale_balance_after: None,
                warnings: vec![],
            });
        }
    }

    let row: Option<(String, String)> = tx
        .query_row(
            "SELECT status, local_date FROM transfers WHERE business_id = ?1 AND id = ?2",
            params![input.business_id, input.transfer_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let (status, orig_date) =
        row.ok_or_else(|| AppError::NotFound("Transfer not found.".into()))?;
    if status != "posted" {
        return Err(AppError::Conflict(
            "Only a posted transfer can be corrected.".into(),
        ));
    }

    let repl = &input.replacement;
    if repl.from_account_id == repl.to_account_id {
        return Err(AppError::Validation(
            "Sending and receiving accounts must be different.".into(),
        ));
    }
    if repl.amount_centavos <= 0 {
        return Err(AppError::Validation(
            "Transfer amount must be greater than zero.".into(),
        ));
    }
    let fee = repl.fee_centavos.unwrap_or(0);
    if fee < 0 {
        return Err(AppError::Validation(
            "Transfer fee cannot be negative.".into(),
        ));
    }
    for aid in [repl.from_account_id, repl.to_account_id] {
        let active: i64 = tx.query_row(
            "SELECT COUNT(*) FROM accounts WHERE business_id = ?1 AND id = ?2 AND archived_at IS NULL",
            params![input.business_id, aid],
            |r| r.get(0),
        )?;
        if active != 1 {
            return Err(AppError::Validation("Choose active accounts.".into()));
        }
    }
    let local_date = match repl
        .local_date
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(d) => validate_non_future_date(d, "Transfer date")?,
        None => orig_date,
    };
    let note = repl
        .note
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let before_accts = snapshot_accounts(&tx, input.business_id)?;

    tx.execute(
        "UPDATE transfers SET status = 'voided', voided_at = ?1 WHERE business_id = ?2 AND id = ?3",
        params![now, input.business_id, input.transfer_id],
    )?;
    tx.execute(
        "UPDATE expenses SET status = 'voided', voided_at = ?1
         WHERE business_id = ?2 AND transfer_id = ?3",
        params![now, input.business_id, input.transfer_id],
    )?;
    reverse_money_entries_for_ref(
        &tx,
        input.business_id,
        "transfers",
        input.transfer_id,
        &now,
        &today,
    )?;

    tx.execute(
        "INSERT INTO transfers (
            business_id, from_account_id, to_account_id, amount_centavos, fee_centavos,
            note, occurred_at, local_date, status
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'posted')",
        params![
            input.business_id,
            repl.from_account_id,
            repl.to_account_id,
            repl.amount_centavos,
            fee,
            note,
            now,
            local_date,
        ],
    )?;
    let new_id = tx.last_insert_rowid();
    apply_money_entry(
        &tx,
        &NewMoneyEntry {
            business_id: input.business_id,
            account_id: repl.from_account_id,
            amount_centavos: -repl.amount_centavos,
            entry_type: "transfer_out",
            ref_table: Some("transfers"),
            ref_id: Some(new_id),
            reverses_entry_id: None,
            occurred_at: &now,
            local_date: &local_date,
        },
    )?;
    apply_money_entry(
        &tx,
        &NewMoneyEntry {
            business_id: input.business_id,
            account_id: repl.to_account_id,
            amount_centavos: repl.amount_centavos,
            entry_type: "transfer_in",
            ref_table: Some("transfers"),
            ref_id: Some(new_id),
            reverses_entry_id: None,
            occurred_at: &now,
            local_date: &local_date,
        },
    )?;
    if fee > 0 {
        tx.execute(
            "INSERT INTO expenses (
                business_id, category, description, amount_centavos, account_id,
                source, transfer_id, occurred_at, local_date, status
             ) VALUES (?1, 'Transfer fees', ?2, ?3, ?4, 'transfer_fee', ?5, ?6, ?7, 'posted')",
            params![
                input.business_id,
                note.as_deref().unwrap_or("Transfer fee"),
                fee,
                repl.from_account_id,
                new_id,
                now,
                local_date,
            ],
        )?;
        apply_money_entry(
            &tx,
            &NewMoneyEntry {
                business_id: input.business_id,
                account_id: repl.from_account_id,
                amount_centavos: -fee,
                entry_type: "transfer_fee",
                ref_table: Some("transfers"),
                ref_id: Some(new_id),
                reverses_entry_id: None,
                occurred_at: &now,
                local_date: &local_date,
            },
        )?;
    }

    record_correction_link(
        &tx,
        input.business_id,
        "transfer",
        input.transfer_id,
        Some(new_id),
        input.reason.as_deref(),
        if input.dry_run {
            None
        } else {
            input.request_id.as_deref()
        },
        &now,
    )?;

    let account_changes =
        check_final_balances_and_build_deltas(&tx, input.business_id, &before_accts)?;
    if !input.dry_run {
        tx.commit()?;
    }

    Ok(CorrectionResult {
        dry_run: input.dry_run,
        record_type: "transfer".into(),
        original_id: input.transfer_id,
        replacement_id: Some(new_id),
        replacement_receipt_no: None,
        account_changes,
        stock_changes: vec![],
        sale_balance_before: None,
        sale_balance_after: None,
        warnings: vec![],
    })
}

// =========================================================================
// 6. CORRECT OWNER ENTRY
// =========================================================================

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CorrectOwnerEntryInput {
    pub business_id: i64,
    pub entry_id: i64,
    pub replacement: RecordOwnerEntryInput,
    pub reason: Option<String>,
    pub request_id: Option<String>,
    #[serde(default)]
    pub dry_run: bool,
}

pub fn correct_owner_entry(
    conn: &mut Connection,
    input: CorrectOwnerEntryInput,
) -> AppResult<CorrectionResult> {
    let now = Utc::now().to_rfc3339();
    let today = Local::now().format("%Y-%m-%d").to_string();

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    ensure_active_biz(&tx, input.business_id)?;

    if !input.dry_run {
        if let Some((orig_id, repl_id)) =
            check_request_id(&tx, input.business_id, input.request_id.as_deref())?
        {
            return Ok(CorrectionResult {
                dry_run: false,
                record_type: "owner_entry".into(),
                original_id: orig_id,
                replacement_id: repl_id,
                replacement_receipt_no: None,
                account_changes: vec![],
                stock_changes: vec![],
                sale_balance_before: None,
                sale_balance_after: None,
                warnings: vec![],
            });
        }
    }

    let row: Option<(String, String)> = tx
        .query_row(
            "SELECT status, local_date FROM owner_entries WHERE business_id = ?1 AND id = ?2",
            params![input.business_id, input.entry_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let (status, orig_date) =
        row.ok_or_else(|| AppError::NotFound("Owner entry not found.".into()))?;
    if status != "posted" {
        return Err(AppError::Conflict(
            "Only a posted owner entry can be corrected.".into(),
        ));
    }

    let repl = &input.replacement;
    if !matches!(repl.direction.as_str(), "withdrawal" | "contribution") {
        return Err(AppError::Validation(
            "Direction must be withdrawal or contribution.".into(),
        ));
    }
    if repl.amount_centavos <= 0 {
        return Err(AppError::Validation(
            "Amount must be greater than zero.".into(),
        ));
    }
    let active: i64 = tx.query_row(
        "SELECT COUNT(*) FROM accounts WHERE business_id = ?1 AND id = ?2 AND archived_at IS NULL",
        params![input.business_id, repl.account_id],
        |r| r.get(0),
    )?;
    if active != 1 {
        return Err(AppError::Validation("Choose an active account.".into()));
    }
    let local_date = match repl
        .local_date
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(d) => validate_non_future_date(d, "Entry date")?,
        None => orig_date,
    };
    let tag = repl
        .tag
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let note = repl
        .note
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let before_accts = snapshot_accounts(&tx, input.business_id)?;

    tx.execute(
        "UPDATE owner_entries SET status = 'voided', voided_at = ?1 WHERE business_id = ?2 AND id = ?3",
        params![now, input.business_id, input.entry_id],
    )?;
    reverse_money_entries_for_ref(
        &tx,
        input.business_id,
        "owner_entries",
        input.entry_id,
        &now,
        &today,
    )?;

    tx.execute(
        "INSERT INTO owner_entries (
            business_id, direction, account_id, amount_centavos, tag, note,
            occurred_at, local_date, status
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'posted')",
        params![
            input.business_id,
            repl.direction,
            repl.account_id,
            repl.amount_centavos,
            tag,
            note,
            now,
            local_date,
        ],
    )?;
    let new_id = tx.last_insert_rowid();
    let (signed_amt, etype) = if repl.direction == "withdrawal" {
        (-repl.amount_centavos, "owner_withdrawal")
    } else {
        (repl.amount_centavos, "owner_contribution")
    };
    apply_money_entry(
        &tx,
        &NewMoneyEntry {
            business_id: input.business_id,
            account_id: repl.account_id,
            amount_centavos: signed_amt,
            entry_type: etype,
            ref_table: Some("owner_entries"),
            ref_id: Some(new_id),
            reverses_entry_id: None,
            occurred_at: &now,
            local_date: &local_date,
        },
    )?;

    record_correction_link(
        &tx,
        input.business_id,
        "owner_entry",
        input.entry_id,
        Some(new_id),
        input.reason.as_deref(),
        if input.dry_run {
            None
        } else {
            input.request_id.as_deref()
        },
        &now,
    )?;

    let account_changes =
        check_final_balances_and_build_deltas(&tx, input.business_id, &before_accts)?;
    if !input.dry_run {
        tx.commit()?;
    }

    Ok(CorrectionResult {
        dry_run: input.dry_run,
        record_type: "owner_entry".into(),
        original_id: input.entry_id,
        replacement_id: Some(new_id),
        replacement_receipt_no: None,
        account_changes,
        stock_changes: vec![],
        sale_balance_before: None,
        sale_balance_after: None,
        warnings: vec![],
    })
}
