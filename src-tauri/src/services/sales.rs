use crate::domain::costing::{allocate_pro_rata, remove_weighted_average_cost};
use crate::domain::money::Centavos;
use crate::error::{AppError, AppResult};
use crate::storage::business::{find_business, get_business_settings};
use crate::storage::inventory::{find_product, insert_stock_movement, NewStockMovement};
use crate::storage::money::{
    apply_money_entry, reverse_money_entries_for_ref, reverse_stock_movements_for_ref,
    NewMoneyEntry,
};
use crate::storage::sales::{
    find_sale_header, list_sale_months, list_sales, AccountNetEffect, SaleDetail, SaleItemDetail,
    SalePaymentDetail, SaleSummary,
};
use chrono::{Local, Utc};
use rusqlite::{params, Connection, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewSaleItemInput {
    pub product_id: i64,
    pub qty: i64,
    pub unit_price_centavos: Centavos,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewSalePaymentInput {
    pub account_id: i64,
    pub amount_centavos: Centavos,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordSaleInput {
    pub business_id: i64,
    pub items: Vec<NewSaleItemInput>,
    pub discount_centavos: Option<Centavos>,
    pub payments: Vec<NewSalePaymentInput>,
    pub change_account_id: Option<i64>,
    pub note: Option<String>,
    pub local_date: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SalesListResponse {
    pub sales: Vec<SaleSummary>,
    pub months: Vec<String>,
    pub has_more: bool,
}

fn format_peso_plain(centavos: i64, currency: &str) -> String {
    let neg = centavos < 0;
    let abs = centavos.abs();
    let whole = abs / 100;
    let frac = abs % 100;
    let prefix = if currency == "PHP" { "PHP " } else { "" };
    let sign = if neg { "-" } else { "" };
    if frac == 0 {
        format!("{sign}{prefix}{whole}")
    } else {
        format!("{sign}{prefix}{whole}.{frac:02}")
    }
}

pub fn get_sales_list(
    conn: &Connection,
    business_id: i64,
    search: Option<&str>,
    month: Option<&str>,
    limit: Option<i64>,
    offset: Option<i64>,
) -> AppResult<SalesListResponse> {
    let lim = limit.unwrap_or(40).clamp(1, 200);
    let off = offset.unwrap_or(0).max(0);
    let mut rows = list_sales(conn, business_id, search, month, lim + 1, off)?;
    let has_more = (rows.len() as i64) > lim;
    if has_more {
        rows.truncate(lim as usize);
    }
    let months = list_sale_months(conn, business_id)?;
    Ok(SalesListResponse {
        sales: rows,
        months,
        has_more,
    })
}

pub fn get_sale_detail(conn: &Connection, business_id: i64, sale_id: i64) -> AppResult<SaleDetail> {
    let biz = find_business(conn, business_id)?
        .ok_or_else(|| AppError::NotFound("Business not found.".into()))?;
    let settings = get_business_settings(conn, business_id)?;
    let hdr = find_sale_header(conn, business_id, sale_id)?
        .ok_or_else(|| AppError::NotFound("Sale not found.".into()))?;

    let crate::storage::sales::SaleHeaderRow {
        id,
        receipt_no,
        subtotal_centavos,
        discount_centavos,
        total_centavos,
        change_centavos,
        change_account_id,
        change_account_name,
        note,
        occurred_at,
        local_date,
        status,
        voided_at,
        void_reason,
    } = hdr;

    let mut item_stmt = conn.prepare(
        "SELECT si.id, si.product_id, p.name, si.qty, si.unit_price_centavos,
                si.line_total_centavos, si.discount_share_centavos, si.cogs_centavos
         FROM sale_items si
         JOIN products p ON p.business_id = si.business_id AND p.id = si.product_id
         WHERE si.business_id = ?1 AND si.sale_id = ?2
         ORDER BY si.id ASC",
    )?;
    let item_rows = item_stmt.query_map(params![business_id, sale_id], |row| {
        let line_total: i64 = row.get(5)?;
        let disc_share: i64 = row.get(6)?;
        let cogs: i64 = row.get(7)?;
        Ok(SaleItemDetail {
            id: row.get(0)?,
            product_id: row.get(1)?,
            product_name: row.get(2)?,
            qty: row.get(3)?,
            unit_price_centavos: row.get(4)?,
            line_total_centavos: line_total,
            discount_share_centavos: disc_share,
            cogs_centavos: cogs,
            profit_centavos: (line_total - disc_share) - cogs,
        })
    })?;
    let mut items = Vec::new();
    for r in item_rows {
        items.push(r?);
    }

    let mut pay_stmt = conn.prepare(
        "SELECT sp.account_id, a.name, sp.amount_centavos
         FROM sale_payments sp
         JOIN accounts a ON a.business_id = sp.business_id AND a.id = sp.account_id
         WHERE sp.business_id = ?1 AND sp.sale_id = ?2
         ORDER BY a.sort_order ASC, sp.id ASC",
    )?;
    let pay_rows = pay_stmt.query_map(params![business_id, sale_id], |row| {
        Ok(SalePaymentDetail {
            account_id: row.get(0)?,
            account_name: row.get(1)?,
            amount_centavos: row.get(2)?,
        })
    })?;
    let mut payments = Vec::new();
    for r in pay_rows {
        payments.push(r?);
    }

    // Net effect per account = received - change_sent
    let mut effect_map: BTreeMap<i64, (String, i64)> = BTreeMap::new();
    for p in &payments {
        effect_map
            .entry(p.account_id)
            .and_modify(|e| e.1 += p.amount_centavos)
            .or_insert_with(|| (p.account_name.clone(), p.amount_centavos));
    }
    if change_centavos > 0 {
        if let Some(ca_id) = change_account_id {
            let ca_name = change_account_name
                .clone()
                .unwrap_or_else(|| "Account".into());
            effect_map
                .entry(ca_id)
                .and_modify(|e| e.1 -= change_centavos)
                .or_insert((ca_name, -change_centavos));
        }
    }
    let account_effects: Vec<AccountNetEffect> = effect_map
        .into_iter()
        .map(
            |(account_id, (account_name, net_centavos))| AccountNetEffect {
                account_id,
                account_name,
                net_centavos,
            },
        )
        .collect();

    let cogs_centavos: i64 = items.iter().map(|i| i.cogs_centavos).sum();
    let profit_centavos = total_centavos - cogs_centavos;

    // Build plain-text receipt for sharing
    let mut lines = vec![
        biz.name.clone(),
        format!("Receipt #{receipt_no}  ({local_date})"),
        "------------------------------".to_string(),
    ];
    for item in &items {
        lines.push(format!(
            "{} x{}  {}",
            item.product_name,
            item.qty,
            format_peso_plain(item.line_total_centavos, &settings.currency)
        ));
    }
    lines.push("------------------------------".to_string());
    if discount_centavos > 0 {
        lines.push(format!(
            "Subtotal: {}",
            format_peso_plain(subtotal_centavos, &settings.currency)
        ));
        lines.push(format!(
            "Discount: -{}",
            format_peso_plain(discount_centavos, &settings.currency)
        ));
    }
    lines.push(format!(
        "TOTAL: {}",
        format_peso_plain(total_centavos, &settings.currency)
    ));
    for p in &payments {
        lines.push(format!(
            "Paid ({}): {}",
            p.account_name,
            format_peso_plain(p.amount_centavos, &settings.currency)
        ));
    }
    if change_centavos > 0 {
        let via = change_account_name.as_deref().unwrap_or("Account");
        lines.push(format!(
            "Change ({via}): {}",
            format_peso_plain(change_centavos, &settings.currency)
        ));
    }
    if status == "voided" {
        lines.push("*** VOIDED ***".to_string());
    }
    if !settings.receipt_footer.trim().is_empty() {
        lines.push(String::new());
        lines.push(settings.receipt_footer.clone());
    }

    Ok(SaleDetail {
        id,
        business_id,
        receipt_no,
        subtotal_centavos,
        discount_centavos,
        total_centavos,
        cogs_centavos,
        profit_centavos,
        change_centavos,
        change_account_id,
        change_account_name,
        note,
        occurred_at,
        local_date,
        status,
        voided_at,
        void_reason,
        items,
        payments,
        account_effects,
        receipt_text: lines.join(
            "
",
        ),
    })
}

pub fn record_sale(conn: &mut Connection, input: RecordSaleInput) -> AppResult<SaleDetail> {
    if input.items.is_empty() {
        return Err(AppError::Validation(
            "Add at least one product to record a sale.".into(),
        ));
    }
    let discount = input.discount_centavos.unwrap_or(0);
    if discount < 0 {
        return Err(AppError::Validation("Discount cannot be negative.".into()));
    }

    // Validate items & compute line totals
    let mut line_totals = Vec::with_capacity(input.items.len());
    let mut subtotal: i64 = 0;
    for item in &input.items {
        if item.qty <= 0 {
            return Err(AppError::Validation("Quantity must be at least 1.".into()));
        }
        if item.unit_price_centavos < 0 {
            return Err(AppError::Validation(
                "Unit price cannot be negative.".into(),
            ));
        }
        let lt = item
            .unit_price_centavos
            .checked_mul(item.qty)
            .ok_or_else(|| AppError::Validation("Line total is too large.".into()))?;
        subtotal = subtotal
            .checked_add(lt)
            .ok_or_else(|| AppError::Validation("Sale subtotal is too large.".into()))?;
        line_totals.push(lt);
    }

    if discount > subtotal {
        return Err(AppError::Validation(
            "Discount cannot be larger than the sale subtotal.".into(),
        ));
    }
    let total_due = subtotal - discount;

    // Combine positive payments per account
    let mut pay_by_acct: BTreeMap<i64, i64> = BTreeMap::new();
    for p in &input.payments {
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
    if total_received < total_due {
        return Err(AppError::Validation(
            "Full payment is required. Received amount is less than the total due.".into(),
        ));
    }
    let change = total_received - total_due;
    let change_account_id = if change > 0 {
        let cid = input.change_account_id.ok_or_else(|| {
            AppError::Validation("Choose which account sends the change (sukli).".into())
        })?;
        Some(cid)
    } else {
        None
    };

    let discount_shares = allocate_pro_rata(&line_totals, discount)?;
    let now = Utc::now().to_rfc3339();
    let local_date = input
        .local_date
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| Local::now().format("%Y-%m-%d").to_string());
    let note = input
        .note
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let biz = find_business(&tx, input.business_id)?
        .ok_or_else(|| AppError::NotFound("Business not found.".into()))?;
    if biz.status != "active" {
        return Err(AppError::Conflict(
            "Cannot record a sale for an archived business.".into(),
        ));
    }

    let receipt_no: i64 = tx.query_row(
        "SELECT COALESCE(MAX(receipt_no), 0) + 1 FROM sales WHERE business_id = ?1",
        params![input.business_id],
        |row| row.get(0),
    )?;

    tx.execute(
        "INSERT INTO sales (
            business_id, receipt_no, subtotal_centavos, discount_centavos, total_centavos,
            change_centavos, change_account_id, note, occurred_at, local_date, status
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 'posted')",
        params![
            input.business_id,
            receipt_no,
            subtotal,
            discount,
            total_due,
            change,
            change_account_id,
            note,
            now,
            local_date,
        ],
    )?;
    let sale_id = tx.last_insert_rowid();

    // Deduct stock per item and write sale_items + stock_movements
    for ((item, &line_total), &disc_share) in input
        .items
        .iter()
        .zip(line_totals.iter())
        .zip(discount_shares.iter())
    {
        let prod = find_product(&tx, input.business_id, item.product_id)?
            .ok_or_else(|| AppError::NotFound("Product not found in this business.".into()))?;
        if prod.archived_at.is_some() {
            return Err(AppError::Conflict(format!(
                "'{}' is archived and cannot be sold.",
                prod.name
            )));
        }
        let cogs =
            remove_weighted_average_cost(prod.stock_qty, prod.stock_value_centavos, item.qty)?;
        let next_qty = prod.stock_qty - item.qty;
        let next_val = prod.stock_value_centavos - cogs;

        tx.execute(
            "UPDATE products
             SET stock_qty = ?1, stock_value_centavos = ?2
             WHERE business_id = ?3 AND id = ?4",
            params![next_qty, next_val, input.business_id, item.product_id],
        )?;

        tx.execute(
            "INSERT INTO sale_items (
                business_id, sale_id, product_id, qty, unit_price_centavos,
                line_total_centavos, discount_share_centavos, cogs_centavos
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                input.business_id,
                sale_id,
                item.product_id,
                item.qty,
                item.unit_price_centavos,
                line_total,
                disc_share,
                cogs,
            ],
        )?;

        let sale_note = format!("Sale #{receipt_no}");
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
                ref_id: Some(sale_id),
                reverses_movement_id: None,
                note: Some(&sale_note),
                occurred_at: &now,
                local_date: &local_date,
            },
        )?;
    }

    // Record payments and money_entries
    for (account_id, amount) in pay_by_acct {
        tx.execute(
            "INSERT INTO sale_payments (business_id, sale_id, account_id, amount_centavos)
             VALUES (?1, ?2, ?3, ?4)",
            params![input.business_id, sale_id, account_id, amount],
        )?;
        apply_money_entry(
            &tx,
            &NewMoneyEntry {
                business_id: input.business_id,
                account_id,
                amount_centavos: amount,
                entry_type: "sale_payment",
                ref_table: Some("sales"),
                ref_id: Some(sale_id),
                reverses_entry_id: None,
                occurred_at: &now,
                local_date: &local_date,
            },
        )?;
    }

    // Record change (sukli) outflow if any
    if let Some(ca_id) = change_account_id {
        apply_money_entry(
            &tx,
            &NewMoneyEntry {
                business_id: input.business_id,
                account_id: ca_id,
                amount_centavos: -change,
                entry_type: "sale_change",
                ref_table: Some("sales"),
                ref_id: Some(sale_id),
                reverses_entry_id: None,
                occurred_at: &now,
                local_date: &local_date,
            },
        )?;
    }

    tx.commit()?;
    get_sale_detail(conn, input.business_id, sale_id)
}

pub fn void_sale(
    conn: &mut Connection,
    business_id: i64,
    sale_id: i64,
    reason: &str,
) -> AppResult<SaleDetail> {
    let clean_reason = reason.trim();
    if clean_reason.is_empty() {
        return Err(AppError::Validation(
            "Enter a reason for voiding this sale.".into(),
        ));
    }

    let now = Utc::now().to_rfc3339();
    let local_date = Local::now().format("%Y-%m-%d").to_string();

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let hdr = find_sale_header(&tx, business_id, sale_id)?
        .ok_or_else(|| AppError::NotFound("Sale not found.".into()))?;
    if hdr.status == "voided" {
        return Err(AppError::Conflict("This sale is already voided.".into()));
    }

    tx.execute(
        "UPDATE sales
         SET status = 'voided', voided_at = ?1, void_reason = ?2
         WHERE business_id = ?3 AND id = ?4",
        params![now, clean_reason, business_id, sale_id],
    )?;

    let rev_note = format!("Void sale #{}: {clean_reason}", hdr.receipt_no);
    reverse_stock_movements_for_ref(
        &tx,
        business_id,
        "sales",
        sale_id,
        &rev_note,
        &now,
        &local_date,
    )?;
    reverse_money_entries_for_ref(&tx, business_id, "sales", sale_id, &now, &local_date)?;

    tx.commit()?;
    get_sale_detail(conn, business_id, sale_id)
}
