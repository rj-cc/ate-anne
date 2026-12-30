use crate::domain::costing::{
    allocate_pro_rata, compute_kilo_line_total, format_qty_for_mode, remove_weighted_average_cost,
};
use crate::domain::money::Centavos;
use crate::error::{AppError, AppResult};
use crate::storage::business::{find_business, get_business_settings};
use crate::storage::inventory::{find_product, insert_stock_movement, NewStockMovement};
use crate::storage::money::{
    apply_money_entry, ensure_sufficient_funds, reverse_money_entries_for_ref,
    reverse_stock_movements_for_ref, NewMoneyEntry,
};
use crate::storage::sales::{
    find_sale_header, list_sale_months, list_sales, AccountNetEffect, CreditPaymentDetail,
    SaleDetail, SaleItemDetail, SalePaymentDetail, SaleSummary,
};
use chrono::{Local, Utc};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewSaleItemInput {
    pub product_id: i64,
    pub qty: i64,
    pub unit_price_centavos: Centavos,
    #[serde(default)]
    pub line_total_centavos: Option<Centavos>,
    #[serde(default)]
    pub entered_by_amount: Option<bool>,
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
    /// Credit (utang) sale: payment can be partial or none.
    #[serde(default)]
    pub is_credit: Option<bool>,
    #[serde(default)]
    pub customer_name: Option<String>,
    #[serde(default)]
    pub due_date: Option<String>,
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
    include_replaced: bool,
) -> AppResult<SalesListResponse> {
    let lim = limit.unwrap_or(40).clamp(1, 200);
    let off = offset.unwrap_or(0).max(0);
    let mut rows = list_sales(
        conn,
        business_id,
        search,
        month,
        lim + 1,
        off,
        include_replaced,
    )?;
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
        "SELECT si.id, si.product_id, p.name, p.sell_mode, si.entered_by_amount, si.qty, si.unit_price_centavos,
                si.line_total_centavos, si.discount_share_centavos, si.cogs_centavos
         FROM sale_items si
         JOIN products p ON p.business_id = si.business_id AND p.id = si.product_id
         WHERE si.business_id = ?1 AND si.sale_id = ?2
         ORDER BY si.id ASC",
    )?;
    let item_rows = item_stmt.query_map(params![business_id, sale_id], |row| {
        let entered_int: i64 = row.get(4)?;
        let line_total: i64 = row.get(7)?;
        let disc_share: i64 = row.get(8)?;
        let cogs: i64 = row.get(9)?;
        Ok(SaleItemDetail {
            id: row.get(0)?,
            product_id: row.get(1)?,
            product_name: row.get(2)?,
            sell_mode: row.get(3)?,
            entered_by_amount: entered_int != 0,
            qty: row.get(5)?,
            unit_price_centavos: row.get(6)?,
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

    let cogs_centavos: i64 = items.iter().map(|i| i.cogs_centavos).sum();
    let profit_centavos = total_centavos - cogs_centavos;

    // Build plain-text receipt for sharing (labels follow the app language)
    let fil = crate::services::business::get_app_language(conn)? == "fil";
    let lbl = |en: &'static str, fi: &'static str| if fil { fi } else { en };
    let mut lines = vec![
        biz.name.clone(),
        format!(
            "{}{receipt_no}  ({local_date})",
            lbl("Receipt #", "Resibo #")
        ),
        "------------------------------".to_string(),
    ];
    for item in &items {
        if item.sell_mode == "kilo" {
            lines.push(format!(
                "{} {} @ {}/kg  {}",
                item.product_name,
                format_qty_for_mode(item.qty, "kilo"),
                format_peso_plain(item.unit_price_centavos, &settings.currency),
                format_peso_plain(item.line_total_centavos, &settings.currency)
            ));
        } else {
            lines.push(format!(
                "{} x{}  {}",
                item.product_name,
                item.qty,
                format_peso_plain(item.line_total_centavos, &settings.currency)
            ));
        }
    }
    lines.push("------------------------------".to_string());
    if discount_centavos > 0 {
        lines.push(format!(
            "{}: {}",
            lbl("Subtotal", "Subtotal"),
            format_peso_plain(subtotal_centavos, &settings.currency)
        ));
        lines.push(format!(
            "{}: -{}",
            lbl("Discount", "Diskwento"),
            format_peso_plain(discount_centavos, &settings.currency)
        ));
    }
    lines.push(format!(
        "{}: {}",
        lbl("TOTAL", "KABUUAN"),
        format_peso_plain(total_centavos, &settings.currency)
    ));
    for p in &payments {
        lines.push(format!(
            "{} ({}): {}",
            lbl("Paid", "Bayad"),
            p.account_name,
            format_peso_plain(p.amount_centavos, &settings.currency)
        ));
    }
    if change_centavos > 0 {
        let via = change_account_name
            .as_deref()
            .unwrap_or(lbl("Account", "Account"));
        lines.push(format!(
            "{} ({via}): {}",
            lbl("Change", "Sukli"),
            format_peso_plain(change_centavos, &settings.currency)
        ));
    }
    if status == "voided" {
        lines.push(lbl("*** VOIDED ***", "*** KANSELADO ***").to_string());
    }
    if !settings.receipt_footer.trim().is_empty() {
        lines.push(String::new());
        lines.push(settings.receipt_footer.clone());
    }

    let (is_credit_i, customer_name, due_date): (i64, Option<String>, Option<String>) = conn
        .query_row(
        "SELECT is_credit, customer_name, due_date FROM sales WHERE business_id = ?1 AND id = ?2",
        params![business_id, sale_id],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
    )?;
    let is_credit = is_credit_i == 1;
    let mut col_stmt = conn.prepare(
        "SELECT cp.id, cp.account_id, a.name, cp.amount_centavos, cp.note, cp.occurred_at, cp.local_date, cp.status
         FROM credit_payments cp
         JOIN accounts a ON a.business_id = cp.business_id AND a.id = cp.account_id
         WHERE cp.business_id = ?1 AND cp.sale_id = ?2
         ORDER BY cp.local_date ASC, cp.id ASC",
    )?;
    let col_rows = col_stmt.query_map(params![business_id, sale_id], |row| {
        Ok(CreditPaymentDetail {
            id: row.get(0)?,
            account_id: row.get(1)?,
            account_name: row.get(2)?,
            amount_centavos: row.get(3)?,
            note: row.get(4)?,
            occurred_at: row.get(5)?,
            local_date: row.get(6)?,
            status: row.get(7)?,
        })
    })?;
    let mut collections = Vec::new();
    for r in col_rows {
        collections.push(r?);
    }
    for c in collections.iter().filter(|c| c.status == "posted") {
        effect_map
            .entry(c.account_id)
            .and_modify(|e| e.1 += c.amount_centavos)
            .or_insert_with(|| (c.account_name.clone(), c.amount_centavos));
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
    let down: i64 = payments.iter().map(|p| p.amount_centavos).sum();
    let collected: i64 = collections
        .iter()
        .filter(|c| c.status == "posted")
        .map(|c| c.amount_centavos)
        .sum();
    let paid_centavos = down + collected - if is_credit { 0 } else { change_centavos };
    let balance_centavos = if is_credit && status == "posted" {
        (total_centavos - down - collected).max(0)
    } else {
        0
    };
    if is_credit {
        if let Some(c) = &customer_name {
            lines.push(format!("{}: {c}", lbl("Customer", "Suki")));
        }
        lines.push(format!(
            "{}: {}",
            lbl("Paid so far", "Nabayaran na"),
            format_peso_plain(down + collected, &settings.currency)
        ));
        for c in collections.iter().filter(|c| c.status == "posted") {
            lines.push(format!(
                "{} {} ({}): {}",
                lbl("Collected", "Nasingil"),
                c.local_date,
                c.account_name,
                format_peso_plain(c.amount_centavos, &settings.currency)
            ));
        }
        if balance_centavos > 0 {
            lines.push(format!(
                "{}: {}",
                lbl("PENDING PAYMENT", "UTANG PA"),
                format_peso_plain(balance_centavos, &settings.currency)
            ));
        }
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
        is_credit,
        customer_name,
        due_date,
        paid_centavos,
        balance_centavos,
        collections,
        corrected_from_receipt_no: conn
            .query_row(
                "SELECT s0.receipt_no FROM corrections c JOIN sales s0 ON s0.business_id = c.business_id AND s0.id = c.original_id WHERE c.business_id = ?1 AND c.record_type = 'sale' AND c.replacement_id = ?2 LIMIT 1",
                params![business_id, sale_id],
                |r| r.get(0),
            )
            .optional()?,
        replaced_by_sale_id: conn
            .query_row(
                "SELECT c.replacement_id FROM corrections c WHERE c.business_id = ?1 AND c.record_type = 'sale' AND c.original_id = ?2 LIMIT 1",
                params![business_id, sale_id],
                |r| r.get(0),
            )
            .optional()?,
        replaced_by_receipt_no: conn
            .query_row(
                "SELECT s1.receipt_no FROM corrections c JOIN sales s1 ON s1.business_id = c.business_id AND s1.id = c.replacement_id WHERE c.business_id = ?1 AND c.record_type = 'sale' AND c.original_id = ?2 LIMIT 1",
                params![business_id, sale_id],
                |r| r.get(0),
            )
            .optional()?,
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

    // Validate items & compute line totals (unit-aware: pieces vs integer grams)
    let mut line_totals = Vec::with_capacity(input.items.len());
    let mut entered_flags = Vec::with_capacity(input.items.len());
    let mut subtotal: i64 = 0;
    for item in &input.items {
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
        let prod_mode: String = conn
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
    let is_credit = input.is_credit.unwrap_or(false);
    let customer_name = input
        .customer_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let due_date = input
        .due_date
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    if let Some(d) = &due_date {
        chrono::NaiveDate::parse_from_str(d, "%Y-%m-%d")
            .map_err(|_| AppError::Validation("Due date must be a valid date.".into()))?;
    }
    if is_credit {
        if customer_name.is_none() {
            return Err(AppError::Validation(
                "Enter the customer's name for a sale with pending payment.".into(),
            ));
        }
        if total_received > total_due {
            return Err(AppError::Validation(
                "The down payment cannot be more than the total due.".into(),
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
        let cid = input.change_account_id.ok_or_else(|| {
            AppError::Validation("Choose which account sends the change (sukli).".into())
        })?;
        Some(cid)
    } else {
        None
    };

    let discount_shares = allocate_pro_rata(&line_totals, discount)?;
    let now_local = Local::now();
    let today = now_local.format("%Y-%m-%d").to_string();
    let local_date = input
        .local_date
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| today.clone());
    let chosen = chrono::NaiveDate::parse_from_str(&local_date, "%Y-%m-%d")
        .map_err(|_| AppError::Validation("Sale date must be a valid date.".into()))?;
    if local_date > today {
        return Err(AppError::Validation(
            "The sale date cannot be in the future.".into(),
        ));
    }
    // A backdated sale keeps today's time of day on the chosen date.
    let now = if local_date == today {
        Utc::now().to_rfc3339()
    } else {
        use chrono::TimeZone;
        let naive = chosen.and_time(now_local.time());
        Local
            .from_local_datetime(&naive)
            .earliest()
            .map(|dt| dt.with_timezone(&Utc).to_rfc3339())
            .unwrap_or_else(|| Utc::now().to_rfc3339())
    };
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

    if let Some(ca_id) = change_account_id {
        let received_in_ca = pay_by_acct.get(&ca_id).copied().unwrap_or(0);
        let net_out = change - received_in_ca;
        if net_out > 0 {
            ensure_sufficient_funds(&tx, input.business_id, ca_id, net_out)?;
        }
    }

    let receipt_no: i64 = tx.query_row(
        "SELECT COALESCE(MAX(receipt_no), 0) + 1 FROM sales WHERE business_id = ?1",
        params![input.business_id],
        |row| row.get(0),
    )?;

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
            now,
            local_date,
            is_credit as i64,
            if is_credit {
                customer_name.clone()
            } else {
                None
            },
            if is_credit { due_date.clone() } else { None },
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
                sale_id,
                item.product_id,
                item.qty,
                item.unit_price_centavos,
                line_total,
                disc_share,
                cogs,
                by_amt,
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
    tx.execute(
        "UPDATE credit_payments SET status = 'voided', voided_at = ?1, void_reason = ?2
         WHERE business_id = ?3 AND sale_id = ?4 AND status = 'posted'",
        params![now, clean_reason, business_id, sale_id],
    )?;

    tx.commit()?;
    get_sale_detail(conn, business_id, sale_id)
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CollectCreditInput {
    pub business_id: i64,
    pub sale_id: i64,
    pub account_id: i64,
    pub amount_centavos: Centavos,
    pub note: Option<String>,
    /// Optional collection date (YYYY-MM-DD). Defaults to today; future dates are rejected.
    pub local_date: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingSale {
    pub sale_id: i64,
    pub receipt_no: i64,
    pub local_date: String,
    pub due_date: Option<String>,
    pub customer_name: String,
    pub note: Option<String>,
    pub total_centavos: Centavos,
    pub paid_centavos: Centavos,
    pub balance_centavos: Centavos,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingCustomer {
    pub customer_name: String,
    pub total_owed_centavos: Centavos,
    pub sales: Vec<PendingSale>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingPayments {
    pub total_owed_centavos: Centavos,
    pub customer_count: i64,
    pub customers: Vec<PendingCustomer>,
}

const BALANCE_SQL: &str = "s.total_centavos
    - COALESCE((SELECT SUM(sp.amount_centavos) FROM sale_payments sp WHERE sp.business_id = s.business_id AND sp.sale_id = s.id), 0)
    - COALESCE((SELECT SUM(cp.amount_centavos) FROM credit_payments cp WHERE cp.business_id = s.business_id AND cp.sale_id = s.id AND cp.status = 'posted'), 0)";

/// Records a payment collected later for a credit (utang) sale, into a chosen account.
pub fn collect_credit_payment(
    conn: &mut Connection,
    input: CollectCreditInput,
) -> AppResult<SaleDetail> {
    if input.amount_centavos <= 0 {
        return Err(AppError::Validation(
            "Enter a payment amount greater than zero.".into(),
        ));
    }
    let now_local = Local::now();
    let today = now_local.format("%Y-%m-%d").to_string();
    let local_date = input
        .local_date
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| today.clone());
    chrono::NaiveDate::parse_from_str(&local_date, "%Y-%m-%d")
        .map_err(|_| AppError::Validation("Payment date must be a valid date.".into()))?;
    if local_date > today {
        return Err(AppError::Validation(
            "The payment date cannot be in the future.".into(),
        ));
    }
    let now = Utc::now().to_rfc3339();
    let note = input
        .note
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let biz = find_business(&tx, input.business_id)?
        .ok_or_else(|| AppError::NotFound("Business not found.".into()))?;
    if biz.status != "active" {
        return Err(AppError::Conflict(
            "Cannot record a payment for an archived business.".into(),
        ));
    }
    let sale: Option<(i64, String, i64, String)> = tx
        .query_row(
            "SELECT s.receipt_no, s.status, s.is_credit, s.local_date FROM sales s
                 WHERE s.business_id = ?1 AND s.id = ?2",
            params![input.business_id, input.sale_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .optional()?;
    let (receipt_no, status, is_credit, sale_date) =
        sale.ok_or_else(|| AppError::NotFound("Sale not found.".into()))?;
    if status != "posted" {
        return Err(AppError::Conflict(
            "This sale is voided, so it cannot receive payments.".into(),
        ));
    }
    if is_credit != 1 {
        return Err(AppError::Conflict(
            "This sale was fully paid when it was recorded.".into(),
        ));
    }
    if local_date < sale_date {
        return Err(AppError::Validation(
            "The payment date cannot be before the sale date.".into(),
        ));
    }
    let balance: i64 = tx.query_row(
        &format!("SELECT {BALANCE_SQL} FROM sales s WHERE s.business_id = ?1 AND s.id = ?2"),
        params![input.business_id, input.sale_id],
        |r| r.get(0),
    )?;
    if balance <= 0 {
        return Err(AppError::Conflict(
            "This sale is already fully paid.".into(),
        ));
    }
    if input.amount_centavos > balance {
        return Err(AppError::Validation(format!(
            "The payment is more than the remaining balance of {}.",
            format_peso_plain(
                balance,
                &get_business_settings(&tx, input.business_id)?.currency
            )
        )));
    }
    let acct_ok: i64 = tx.query_row(
        "SELECT COUNT(*) FROM accounts WHERE business_id = ?1 AND id = ?2 AND archived_at IS NULL",
        params![input.business_id, input.account_id],
        |r| r.get(0),
    )?;
    if acct_ok != 1 {
        return Err(AppError::Validation(
            "That account is not available. Choose another account.".into(),
        ));
    }
    let money_entry_id = apply_money_entry(
        &tx,
        &NewMoneyEntry {
            business_id: input.business_id,
            account_id: input.account_id,
            amount_centavos: input.amount_centavos,
            entry_type: "sale_payment",
            ref_table: Some("sales"),
            ref_id: Some(input.sale_id),
            reverses_entry_id: None,
            occurred_at: &now,
            local_date: &local_date,
        },
    )?;
    tx.execute(
        "INSERT INTO credit_payments (business_id, sale_id, account_id, amount_centavos, note, occurred_at, local_date, status, money_entry_id)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'posted', ?8)",
        params![
            input.business_id,
            input.sale_id,
            input.account_id,
            input.amount_centavos,
            note,
            now,
            local_date,
            money_entry_id
        ],
    )?;
    let _ = receipt_no;
    tx.commit()?;
    get_sale_detail(conn, input.business_id, input.sale_id)
}

/// Posted credit sales that still have a balance, grouped by customer.
pub fn list_pending_payments(conn: &Connection, business_id: i64) -> AppResult<PendingPayments> {
    let sql = format!(
        "SELECT s.id, s.receipt_no, s.local_date, s.due_date, COALESCE(s.customer_name, ''), s.note,
                s.total_centavos, {BALANCE_SQL} AS balance
         FROM sales s
         WHERE s.business_id = ?1 AND s.is_credit = 1 AND s.status = 'posted'
         ORDER BY lower(COALESCE(s.customer_name, '')) ASC, s.local_date ASC, s.id ASC"
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(params![business_id], |r| {
        let total: i64 = r.get(6)?;
        let balance: i64 = r.get(7)?;
        Ok(PendingSale {
            sale_id: r.get(0)?,
            receipt_no: r.get(1)?,
            local_date: r.get(2)?,
            due_date: r.get(3)?,
            customer_name: r.get(4)?,
            note: r.get(5)?,
            total_centavos: total,
            paid_centavos: total - balance,
            balance_centavos: balance,
        })
    })?;
    let mut groups: Vec<PendingCustomer> = Vec::new();
    let mut total_owed = 0;
    for r in rows {
        let sale = r?;
        if sale.balance_centavos <= 0 {
            continue;
        }
        total_owed += sale.balance_centavos;
        let key = sale.customer_name.trim().to_lowercase();
        if let Some(g) = groups
            .iter_mut()
            .find(|g| g.customer_name.trim().to_lowercase() == key)
        {
            g.total_owed_centavos += sale.balance_centavos;
            g.sales.push(sale);
        } else {
            groups.push(PendingCustomer {
                customer_name: sale.customer_name.clone(),
                total_owed_centavos: sale.balance_centavos,
                sales: vec![sale],
            });
        }
    }
    groups.sort_by_key(|g| std::cmp::Reverse(g.total_owed_centavos));
    Ok(PendingPayments {
        total_owed_centavos: total_owed,
        customer_count: groups.len() as i64,
        customers: groups,
    })
}

/// Earlier customer names, most recently used first, for suggestions.
pub fn list_customer_names(conn: &Connection, business_id: i64) -> AppResult<Vec<String>> {
    let mut stmt = conn.prepare(
        "SELECT customer_name FROM sales
         WHERE business_id = ?1 AND customer_name IS NOT NULL AND trim(customer_name) <> ''
         GROUP BY lower(trim(customer_name))
         ORDER BY MAX(id) DESC
         LIMIT 200",
    )?;
    let rows = stmt.query_map(params![business_id], |r| r.get::<_, String>(0))?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r?);
    }
    Ok(out)
}
