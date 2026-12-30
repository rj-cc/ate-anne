use crate::domain::costing::allocate_pro_rata;
use crate::domain::money::Centavos;
use crate::error::{AppError, AppResult};
use crate::storage::business::{find_business, list_accounts, Account};
use crate::storage::finance::{
    find_stock_in_detail, list_expenses, list_money_history, list_owner_entries, list_transfers,
    ExpenseRecord, MoneyHistoryItem, OwnerEntryRecord, StockInDetail, TransferRecord,
};
use crate::storage::inventory::{find_product, insert_stock_movement, NewStockMovement};
use crate::storage::money::{
    apply_money_entry, ensure_sufficient_funds, reverse_money_entries_for_ref,
    reverse_stock_movements_for_ref, NewMoneyEntry,
};
use chrono::{Local, Utc};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StockInLineInput {
    pub product_id: i64,
    pub qty: i64,
    pub line_amount_centavos: Centavos,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordStockInInput {
    pub business_id: i64,
    #[serde(default)]
    /// Paying account. Not needed when `is_opening` is true.
    pub account_id: Option<i64>,
    /// Opening / initial stock: adds stock and cost without deducting money.
    #[serde(default)]
    pub is_opening: Option<bool>,
    pub lines: Vec<StockInLineInput>,
    pub shipping_centavos: Option<Centavos>,
    pub supplier_note: Option<String>,
    pub local_date: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordExpenseInput {
    pub business_id: i64,
    pub account_id: i64,
    pub category: String,
    pub description: Option<String>,
    pub amount_centavos: Centavos,
    pub local_date: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordOwnerEntryInput {
    pub business_id: i64,
    pub direction: String,
    pub account_id: i64,
    pub amount_centavos: Centavos,
    pub tag: Option<String>,
    pub note: Option<String>,
    pub local_date: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordTransferInput {
    pub business_id: i64,
    pub from_account_id: i64,
    pub to_account_id: i64,
    pub amount_centavos: Centavos,
    pub fee_centavos: Option<Centavos>,
    pub note: Option<String>,
    pub local_date: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdjustBalanceInput {
    pub business_id: i64,
    pub account_id: i64,
    pub counted_balance_centavos: Centavos,
    pub reason: String,
    pub local_date: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateAccountInput {
    pub business_id: i64,
    pub name: String,
    pub kind: String,
    pub opening_balance_centavos: Option<Centavos>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CashBankOverview {
    pub accounts: Vec<Account>,
    pub history: Vec<MoneyHistoryItem>,
    pub transfers: Vec<TransferRecord>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OwnerMoneyOverview {
    pub entries: Vec<OwnerEntryRecord>,
    pub total_withdrawals_centavos: Centavos,
    pub total_contributions_centavos: Centavos,
    pub net_draws_centavos: Centavos,
}

fn clean_opt(s: Option<String>) -> Option<String> {
    s.map(|v| v.trim().to_string()).filter(|v| !v.is_empty())
}

fn resolve_date(d: Option<String>) -> String {
    clean_opt(d).unwrap_or_else(|| Local::now().format("%Y-%m-%d").to_string())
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

pub fn get_cash_bank_overview(
    conn: &Connection,
    business_id: i64,
    account_id: Option<i64>,
) -> AppResult<CashBankOverview> {
    let accounts = list_accounts(conn, business_id)?;
    let history = list_money_history(conn, business_id, account_id, 100)?;
    let transfers = list_transfers(conn, business_id, 40)?;
    Ok(CashBankOverview {
        accounts,
        history,
        transfers,
    })
}

pub fn get_owner_money_overview(
    conn: &Connection,
    business_id: i64,
) -> AppResult<OwnerMoneyOverview> {
    let entries = list_owner_entries(conn, business_id, 100)?;
    let (w, c): (i64, i64) = conn.query_row(
        "SELECT
            COALESCE(SUM(CASE WHEN direction = 'withdrawal' AND status = 'posted' THEN amount_centavos ELSE 0 END), 0),
            COALESCE(SUM(CASE WHEN direction = 'contribution' AND status = 'posted' THEN amount_centavos ELSE 0 END), 0)
         FROM owner_entries
         WHERE business_id = ?1",
        params![business_id],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    Ok(OwnerMoneyOverview {
        entries,
        total_withdrawals_centavos: w,
        total_contributions_centavos: c,
        net_draws_centavos: w - c,
    })
}

pub fn create_account(conn: &mut Connection, input: CreateAccountInput) -> AppResult<Account> {
    let name = input.name.trim().to_string();
    if name.is_empty() {
        return Err(AppError::Validation("Account name cannot be empty.".into()));
    }
    if !matches!(input.kind.as_str(), "cash" | "ewallet" | "bank") {
        return Err(AppError::Validation(
            "Account kind must be cash, ewallet, or bank.".into(),
        ));
    }
    let opening = input.opening_balance_centavos.unwrap_or(0);
    let now = Utc::now().to_rfc3339();
    let local_date = Local::now().format("%Y-%m-%d").to_string();

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    ensure_active_biz(&tx, input.business_id)?;

    let next_order: i64 = tx.query_row(
        "SELECT COALESCE(MAX(sort_order), 0) + 1 FROM accounts WHERE business_id = ?1",
        params![input.business_id],
        |row| row.get(0),
    )?;
    tx.execute(
        "INSERT INTO accounts (business_id, name, kind, balance_centavos, sort_order)
         VALUES (?1, ?2, ?3, 0, ?4)",
        params![input.business_id, name, input.kind, next_order],
    )?;
    let account_id = tx.last_insert_rowid();

    if opening != 0 {
        apply_money_entry(
            &tx,
            &NewMoneyEntry {
                business_id: input.business_id,
                account_id,
                amount_centavos: opening,
                entry_type: "opening",
                ref_table: None,
                ref_id: None,
                reverses_entry_id: None,
                occurred_at: &now,
                local_date: &local_date,
            },
        )?;
    }

    tx.commit()?;
    list_accounts(conn, input.business_id)?
        .into_iter()
        .find(|a| a.id == account_id)
        .ok_or_else(|| AppError::Internal("Created account could not be reloaded.".into()))
}

pub fn record_stock_in(
    conn: &mut Connection,
    input: RecordStockInInput,
) -> AppResult<StockInDetail> {
    if input.lines.is_empty() {
        return Err(AppError::Validation(
            "Add at least one product line to Stock in.".into(),
        ));
    }
    let shipping = input.shipping_centavos.unwrap_or(0);
    if shipping < 0 {
        return Err(AppError::Validation(
            "Shipping fee cannot be negative.".into(),
        ));
    }

    let mut weights = Vec::with_capacity(input.lines.len());
    let mut lines_total: i64 = 0;
    for l in &input.lines {
        if l.qty <= 0 {
            return Err(AppError::Validation(
                "Stock in quantity must be at least 1.".into(),
            ));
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

    let now = Utc::now().to_rfc3339();
    let local_date = resolve_date(input.local_date);
    let supplier_note = clean_opt(input.supplier_note);
    let is_opening = input.is_opening.unwrap_or(false);

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    ensure_active_biz(&tx, input.business_id)?;

    // Opening stock keeps a reference account only to satisfy the stored link;
    // no money entry is written, so no balance changes.
    let account_id: i64 = if is_opening {
        match input.account_id {
            Some(id) => id,
            None => tx
                .query_row(
                    "SELECT id FROM accounts WHERE business_id = ?1 ORDER BY (archived_at IS NULL) DESC, sort_order ASC, id ASC LIMIT 1",
                    params![input.business_id],
                    |row| row.get(0),
                )
                .optional()?
                .ok_or_else(|| AppError::Validation("Add an account before recording stock.".into()))?,
        }
    } else {
        input.account_id.ok_or_else(|| {
            AppError::Validation("Choose which account paid for this stock.".into())
        })?
    };
    let account_ok: i64 = tx.query_row(
        "SELECT COUNT(*) FROM accounts WHERE business_id = ?1 AND id = ?2 AND archived_at IS NULL",
        params![input.business_id, account_id],
        |row| row.get(0),
    )?;
    if account_ok != 1 && !is_opening {
        return Err(AppError::Validation(
            "That account is not available. Choose another account.".into(),
        ));
    }

    if grand_total > 0 && !is_opening {
        ensure_sufficient_funds(&tx, input.business_id, account_id, grand_total)?;
    }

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
    let stock_in_id = tx.last_insert_rowid();

    for (line, &ship_share) in input.lines.iter().zip(shipping_shares.iter()) {
        let prod = find_product(&tx, input.business_id, line.product_id)?
            .ok_or_else(|| AppError::NotFound("Product not found in this business.".into()))?;
        let landed = line.line_amount_centavos + ship_share;
        let next_qty = prod.stock_qty + line.qty;
        let next_val = prod.stock_value_centavos + landed;

        tx.execute(
            "INSERT INTO stock_in_lines (
                business_id, stock_in_id, product_id, qty,
                line_amount_centavos, shipping_share_centavos, landed_cost_centavos
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                input.business_id,
                stock_in_id,
                line.product_id,
                line.qty,
                line.line_amount_centavos,
                ship_share,
                landed,
            ],
        )?;

        tx.execute(
            "UPDATE products
             SET stock_qty = ?1, stock_value_centavos = ?2, opening_done = 1
             WHERE business_id = ?3 AND id = ?4",
            params![next_qty, next_val, input.business_id, line.product_id],
        )?;

        let mv_note = if is_opening {
            "Opening stock (no payment)"
        } else {
            supplier_note.as_deref().unwrap_or("Stock buy")
        };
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
                ref_id: Some(stock_in_id),
                reverses_movement_id: None,
                note: Some(mv_note),
                occurred_at: &now,
                local_date: &local_date,
            },
        )?;
    }

    // Deduct grand total ONCE from the paying account (never for opening stock)
    if grand_total > 0 && !is_opening {
        apply_money_entry(
            &tx,
            &NewMoneyEntry {
                business_id: input.business_id,
                account_id,
                amount_centavos: -grand_total,
                entry_type: "stock_in",
                ref_table: Some("stock_ins"),
                ref_id: Some(stock_in_id),
                reverses_entry_id: None,
                occurred_at: &now,
                local_date: &local_date,
            },
        )?;
    }

    tx.commit()?;
    find_stock_in_detail(conn, input.business_id, stock_in_id)?
        .ok_or_else(|| AppError::Internal("Created stock in could not be reloaded.".into()))
}

pub fn get_stock_in_detail(
    conn: &Connection,
    business_id: i64,
    stock_in_id: i64,
) -> AppResult<StockInDetail> {
    find_stock_in_detail(conn, business_id, stock_in_id)?
        .ok_or_else(|| AppError::NotFound("Stock buy not found.".into()))
}

pub fn void_stock_in(
    conn: &mut Connection,
    business_id: i64,
    stock_in_id: i64,
    reason: &str,
) -> AppResult<StockInDetail> {
    let clean_reason = reason.trim();
    if clean_reason.is_empty() {
        return Err(AppError::Validation(
            "Enter a reason for voiding this stock buy.".into(),
        ));
    }
    let now = Utc::now().to_rfc3339();
    let local_date = Local::now().format("%Y-%m-%d").to_string();

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let detail = find_stock_in_detail(&tx, business_id, stock_in_id)?
        .ok_or_else(|| AppError::NotFound("Stock buy not found.".into()))?;
    if detail.status == "voided" {
        return Err(AppError::Conflict(
            "This stock buy is already voided.".into(),
        ));
    }

    tx.execute(
        "UPDATE stock_ins
         SET status = 'voided', voided_at = ?1, void_reason = ?2
         WHERE business_id = ?3 AND id = ?4",
        params![now, clean_reason, business_id, stock_in_id],
    )?;

    reverse_stock_movements_for_ref(
        &tx,
        business_id,
        "stock_ins",
        stock_in_id,
        &format!("Void stock buy: {clean_reason}"),
        &now,
        &local_date,
    )?;
    reverse_money_entries_for_ref(
        &tx,
        business_id,
        "stock_ins",
        stock_in_id,
        &now,
        &local_date,
    )?;

    tx.commit()?;
    get_stock_in_detail(conn, business_id, stock_in_id)
}

pub fn record_expense(
    conn: &mut Connection,
    input: RecordExpenseInput,
) -> AppResult<ExpenseRecord> {
    let category = input.category.trim().to_string();
    if category.is_empty() {
        return Err(AppError::Validation(
            "Choose or enter an expense category.".into(),
        ));
    }
    if input.amount_centavos <= 0 {
        return Err(AppError::Validation(
            "Expense amount must be greater than zero.".into(),
        ));
    }
    let desc = clean_opt(input.description);
    let now = Utc::now().to_rfc3339();
    let local_date = resolve_date(input.local_date);

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    ensure_active_biz(&tx, input.business_id)?;

    ensure_sufficient_funds(
        &tx,
        input.business_id,
        input.account_id,
        input.amount_centavos,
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
            input.amount_centavos,
            input.account_id,
            now,
            local_date,
        ],
    )?;
    let expense_id = tx.last_insert_rowid();

    apply_money_entry(
        &tx,
        &NewMoneyEntry {
            business_id: input.business_id,
            account_id: input.account_id,
            amount_centavos: -input.amount_centavos,
            entry_type: "expense",
            ref_table: Some("expenses"),
            ref_id: Some(expense_id),
            reverses_entry_id: None,
            occurred_at: &now,
            local_date: &local_date,
        },
    )?;

    tx.commit()?;
    list_expenses(conn, input.business_id, 100)?
        .into_iter()
        .find(|e| e.id == expense_id)
        .ok_or_else(|| AppError::Internal("Created expense could not be reloaded.".into()))
}

pub fn void_expense(conn: &mut Connection, business_id: i64, expense_id: i64) -> AppResult<()> {
    let now = Utc::now().to_rfc3339();
    let local_date = Local::now().format("%Y-%m-%d").to_string();

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let row: Option<(String, String)> = tx
        .query_row(
            "SELECT status, source FROM expenses WHERE business_id = ?1 AND id = ?2",
            params![business_id, expense_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let (status, source) = row.ok_or_else(|| AppError::NotFound("Expense not found.".into()))?;
    if source == "transfer_fee" {
        return Err(AppError::Conflict(
            "Void the transfer in Cash and Bank to reverse its transfer fee.".into(),
        ));
    }
    if status == "voided" {
        return Err(AppError::Conflict("Expense is already voided.".into()));
    }

    tx.execute(
        "UPDATE expenses SET status = 'voided', voided_at = ?1 WHERE business_id = ?2 AND id = ?3",
        params![now, business_id, expense_id],
    )?;
    reverse_money_entries_for_ref(&tx, business_id, "expenses", expense_id, &now, &local_date)?;
    tx.commit()?;
    Ok(())
}

pub fn record_owner_entry(
    conn: &mut Connection,
    input: RecordOwnerEntryInput,
) -> AppResult<OwnerEntryRecord> {
    if !matches!(input.direction.as_str(), "withdrawal" | "contribution") {
        return Err(AppError::Validation(
            "Direction must be withdrawal or contribution.".into(),
        ));
    }
    if input.amount_centavos <= 0 {
        return Err(AppError::Validation(
            "Amount must be greater than zero.".into(),
        ));
    }
    let tag = clean_opt(input.tag);
    let note = clean_opt(input.note);
    let now = Utc::now().to_rfc3339();
    let local_date = resolve_date(input.local_date);

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    ensure_active_biz(&tx, input.business_id)?;

    if input.direction == "withdrawal" {
        ensure_sufficient_funds(
            &tx,
            input.business_id,
            input.account_id,
            input.amount_centavos,
        )?;
    }

    tx.execute(
        "INSERT INTO owner_entries (
            business_id, direction, account_id, amount_centavos, tag, note,
            occurred_at, local_date, status
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'posted')",
        params![
            input.business_id,
            input.direction,
            input.account_id,
            input.amount_centavos,
            tag,
            note,
            now,
            local_date,
        ],
    )?;
    let entry_id = tx.last_insert_rowid();

    let (signed_amt, etype) = if input.direction == "withdrawal" {
        (-input.amount_centavos, "owner_withdrawal")
    } else {
        (input.amount_centavos, "owner_contribution")
    };

    apply_money_entry(
        &tx,
        &NewMoneyEntry {
            business_id: input.business_id,
            account_id: input.account_id,
            amount_centavos: signed_amt,
            entry_type: etype,
            ref_table: Some("owner_entries"),
            ref_id: Some(entry_id),
            reverses_entry_id: None,
            occurred_at: &now,
            local_date: &local_date,
        },
    )?;

    tx.commit()?;
    list_owner_entries(conn, input.business_id, 100)?
        .into_iter()
        .find(|o| o.id == entry_id)
        .ok_or_else(|| AppError::Internal("Created owner entry could not be reloaded.".into()))
}

pub fn void_owner_entry(conn: &mut Connection, business_id: i64, entry_id: i64) -> AppResult<()> {
    let now = Utc::now().to_rfc3339();
    let local_date = Local::now().format("%Y-%m-%d").to_string();

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let status: Option<String> = tx
        .query_row(
            "SELECT status FROM owner_entries WHERE business_id = ?1 AND id = ?2",
            params![business_id, entry_id],
            |r| r.get(0),
        )
        .optional()?;
    let status = status.ok_or_else(|| AppError::NotFound("Entry not found.".into()))?;
    if status == "voided" {
        return Err(AppError::Conflict("Entry is already voided.".into()));
    }

    tx.execute(
        "UPDATE owner_entries SET status = 'voided', voided_at = ?1 WHERE business_id = ?2 AND id = ?3",
        params![now, business_id, entry_id],
    )?;
    reverse_money_entries_for_ref(
        &tx,
        business_id,
        "owner_entries",
        entry_id,
        &now,
        &local_date,
    )?;
    tx.commit()?;
    Ok(())
}

pub fn record_transfer(
    conn: &mut Connection,
    input: RecordTransferInput,
) -> AppResult<TransferRecord> {
    if input.from_account_id == input.to_account_id {
        return Err(AppError::Validation(
            "Sending and receiving accounts must be different.".into(),
        ));
    }
    if input.amount_centavos <= 0 {
        return Err(AppError::Validation(
            "Transfer amount must be greater than zero.".into(),
        ));
    }
    let fee = input.fee_centavos.unwrap_or(0);
    if fee < 0 {
        return Err(AppError::Validation(
            "Transfer fee cannot be negative.".into(),
        ));
    }
    let note = clean_opt(input.note);
    let now = Utc::now().to_rfc3339();
    let local_date = resolve_date(input.local_date);

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    ensure_active_biz(&tx, input.business_id)?;

    let needed = input
        .amount_centavos
        .checked_add(fee)
        .ok_or_else(|| AppError::Validation("Transfer total is too large.".into()))?;
    ensure_sufficient_funds(&tx, input.business_id, input.from_account_id, needed)?;

    tx.execute(
        "INSERT INTO transfers (
            business_id, from_account_id, to_account_id, amount_centavos, fee_centavos,
            note, occurred_at, local_date, status
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'posted')",
        params![
            input.business_id,
            input.from_account_id,
            input.to_account_id,
            input.amount_centavos,
            fee,
            note,
            now,
            local_date,
        ],
    )?;
    let transfer_id = tx.last_insert_rowid();

    apply_money_entry(
        &tx,
        &NewMoneyEntry {
            business_id: input.business_id,
            account_id: input.from_account_id,
            amount_centavos: -input.amount_centavos,
            entry_type: "transfer_out",
            ref_table: Some("transfers"),
            ref_id: Some(transfer_id),
            reverses_entry_id: None,
            occurred_at: &now,
            local_date: &local_date,
        },
    )?;

    apply_money_entry(
        &tx,
        &NewMoneyEntry {
            business_id: input.business_id,
            account_id: input.to_account_id,
            amount_centavos: input.amount_centavos,
            entry_type: "transfer_in",
            ref_table: Some("transfers"),
            ref_id: Some(transfer_id),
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
                input.from_account_id,
                transfer_id,
                now,
                local_date,
            ],
        )?;

        apply_money_entry(
            &tx,
            &NewMoneyEntry {
                business_id: input.business_id,
                account_id: input.from_account_id,
                amount_centavos: -fee,
                entry_type: "transfer_fee",
                ref_table: Some("transfers"),
                ref_id: Some(transfer_id),
                reverses_entry_id: None,
                occurred_at: &now,
                local_date: &local_date,
            },
        )?;
    }

    tx.commit()?;
    list_transfers(conn, input.business_id, 50)?
        .into_iter()
        .find(|t| t.id == transfer_id)
        .ok_or_else(|| AppError::Internal("Created transfer could not be reloaded.".into()))
}

pub fn void_transfer(conn: &mut Connection, business_id: i64, transfer_id: i64) -> AppResult<()> {
    let now = Utc::now().to_rfc3339();
    let local_date = Local::now().format("%Y-%m-%d").to_string();

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let status: Option<String> = tx
        .query_row(
            "SELECT status FROM transfers WHERE business_id = ?1 AND id = ?2",
            params![business_id, transfer_id],
            |r| r.get(0),
        )
        .optional()?;
    let status = status.ok_or_else(|| AppError::NotFound("Transfer not found.".into()))?;
    if status == "voided" {
        return Err(AppError::Conflict("Transfer is already voided.".into()));
    }

    tx.execute(
        "UPDATE transfers SET status = 'voided', voided_at = ?1 WHERE business_id = ?2 AND id = ?3",
        params![now, business_id, transfer_id],
    )?;
    tx.execute(
        "UPDATE expenses SET status = 'voided', voided_at = ?1
         WHERE business_id = ?2 AND transfer_id = ?3",
        params![now, business_id, transfer_id],
    )?;
    reverse_money_entries_for_ref(
        &tx,
        business_id,
        "transfers",
        transfer_id,
        &now,
        &local_date,
    )?;

    tx.commit()?;
    Ok(())
}

pub fn adjust_balance(conn: &mut Connection, input: AdjustBalanceInput) -> AppResult<Account> {
    let reason = input.reason.trim().to_string();
    if reason.is_empty() {
        return Err(AppError::Validation(
            "Enter a reason for the balance adjustment.".into(),
        ));
    }
    let now = Utc::now().to_rfc3339();
    let local_date = resolve_date(input.local_date);

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    ensure_active_biz(&tx, input.business_id)?;

    let current: i64 = tx
        .query_row(
            "SELECT balance_centavos FROM accounts WHERE business_id = ?1 AND id = ?2",
            params![input.business_id, input.account_id],
            |row| row.get(0),
        )
        .optional()?
        .ok_or_else(|| AppError::NotFound("Account not found.".into()))?;

    let diff = input.counted_balance_centavos - current;
    if diff == 0 {
        return Err(AppError::Validation(
            "Counted balance matches the current balance.".into(),
        ));
    }

    tx.execute(
        "INSERT INTO adjustments (
            business_id, kind, account_id, counted_balance_centavos, reason, occurred_at, local_date
         ) VALUES (?1, 'balance', ?2, ?3, ?4, ?5, ?6)",
        params![
            input.business_id,
            input.account_id,
            input.counted_balance_centavos,
            reason,
            now,
            local_date,
        ],
    )?;
    let adj_id = tx.last_insert_rowid();

    apply_money_entry(
        &tx,
        &NewMoneyEntry {
            business_id: input.business_id,
            account_id: input.account_id,
            amount_centavos: diff,
            entry_type: "adjustment",
            ref_table: Some("adjustments"),
            ref_id: Some(adj_id),
            reverses_entry_id: None,
            occurred_at: &now,
            local_date: &local_date,
        },
    )?;

    tx.commit()?;
    list_accounts(conn, input.business_id)?
        .into_iter()
        .find(|a| a.id == input.account_id)
        .ok_or_else(|| AppError::NotFound("Account not found.".into()))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeleteAccountResult {
    pub account_id: i64,
    /// "removed" when the account was never used, "archived" when it has history.
    pub outcome: String,
}

/// Deletes an account. Never used: removed outright. Used with a zero balance:
/// archived, so it leaves pickers while history keeps its name. A nonzero
/// balance must be transferred or settled first. At least one active account stays.
pub fn delete_account(
    conn: &mut Connection,
    business_id: i64,
    account_id: i64,
) -> AppResult<DeleteAccountResult> {
    let now = Utc::now().to_rfc3339();
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    ensure_active_biz(&tx, business_id)?;
    let row: Option<(i64, Option<String>)> = tx
        .query_row(
            "SELECT balance_centavos, archived_at FROM accounts WHERE business_id = ?1 AND id = ?2",
            params![business_id, account_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let (balance, archived) = row.ok_or_else(|| AppError::NotFound("Account not found.".into()))?;
    if archived.is_some() {
        return Err(AppError::NotFound("Account not found.".into()));
    }
    let active: i64 = tx.query_row(
        "SELECT COUNT(*) FROM accounts WHERE business_id = ?1 AND archived_at IS NULL",
        params![business_id],
        |r| r.get(0),
    )?;
    if active <= 1 {
        return Err(AppError::Conflict(
            "Keep at least one account. Add another account before deleting this one.".into(),
        ));
    }
    if balance != 0 {
        return Err(AppError::Conflict(
            "This account still has a balance. Transfer or settle it to zero before deleting it."
                .into(),
        ));
    }
    let used: i64 = tx.query_row(
        "SELECT (SELECT COUNT(*) FROM money_entries WHERE business_id = ?1 AND account_id = ?2)
              + (SELECT COUNT(*) FROM stock_ins WHERE business_id = ?1 AND account_id = ?2)
              + (SELECT COUNT(*) FROM sales WHERE business_id = ?1 AND change_account_id = ?2)
              + (SELECT COUNT(*) FROM sale_payments WHERE business_id = ?1 AND account_id = ?2)
              + (SELECT COUNT(*) FROM transfers WHERE business_id = ?1 AND (from_account_id = ?2 OR to_account_id = ?2))
              + (SELECT COUNT(*) FROM expenses WHERE business_id = ?1 AND account_id = ?2)
              + (SELECT COUNT(*) FROM owner_entries WHERE business_id = ?1 AND account_id = ?2)
              + (SELECT COUNT(*) FROM adjustments WHERE business_id = ?1 AND account_id = ?2)
              + (SELECT COUNT(*) FROM credit_payments WHERE business_id = ?1 AND account_id = ?2)",
        params![business_id, account_id],
        |r| r.get(0),
    )?;
    let outcome = if used == 0 {
        tx.execute(
            "DELETE FROM accounts WHERE business_id = ?1 AND id = ?2",
            params![business_id, account_id],
        )?;
        "removed"
    } else {
        tx.execute(
            "UPDATE accounts SET archived_at = ?1 WHERE business_id = ?2 AND id = ?3",
            params![now, business_id, account_id],
        )?;
        "archived"
    };
    tx.commit()?;
    Ok(DeleteAccountResult {
        account_id,
        outcome: outcome.into(),
    })
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartingBalanceEntry {
    pub account_id: i64,
    pub amount_centavos: Centavos,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetStartingBalancesInput {
    pub business_id: i64,
    pub entries: Vec<StartingBalanceEntry>,
    pub local_date: Option<String>,
}

/// Record initial starting money (opening entries) for one or more accounts with no reason required.
pub fn set_starting_balances(
    conn: &mut Connection,
    input: SetStartingBalancesInput,
) -> AppResult<Vec<Account>> {
    for e in &input.entries {
        if e.amount_centavos < 0 {
            return Err(AppError::Validation(
                "Starting money cannot be negative.".into(),
            ));
        }
    }
    let now = Utc::now().to_rfc3339();
    let local_date = resolve_date(input.local_date);
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    ensure_active_biz(&tx, input.business_id)?;
    for e in &input.entries {
        if e.amount_centavos == 0 {
            continue;
        }
        apply_money_entry(
            &tx,
            &NewMoneyEntry {
                business_id: input.business_id,
                account_id: e.account_id,
                amount_centavos: e.amount_centavos,
                entry_type: "opening",
                ref_table: None,
                ref_id: None,
                reverses_entry_id: None,
                occurred_at: &now,
                local_date: &local_date,
            },
        )?;
    }
    tx.commit()?;
    list_accounts(conn, input.business_id)
}
