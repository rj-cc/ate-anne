use crate::domain::costing::{average_cost_per_unit_centavos, format_qty_csv};
use crate::domain::money::Centavos;
use crate::error::{AppError, AppResult};
use crate::storage::reports::{self, DashboardSummary, ReportSummary};
use chrono::Local;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CsvExportResult {
    pub file_path: String,
    pub file_name: String,
    pub row_count: usize,
    pub csv_text: String,
}

pub fn get_dashboard_summary(
    conn: &Connection,
    business_id: i64,
    today_override: Option<&str>,
) -> AppResult<DashboardSummary> {
    let today = match today_override {
        Some(t) if t.len() == 10 => t.to_string(),
        _ => Local::now().format("%Y-%m-%d").to_string(),
    };
    let month_prefix = today[0..7].to_string();
    reports::query_dashboard_summary(conn, business_id, &today, &month_prefix)
}

pub fn get_report_summary(
    conn: &Connection,
    business_id: i64,
    from_date: &str,
    to_date: &str,
) -> AppResult<ReportSummary> {
    if from_date.len() != 10 || to_date.len() != 10 {
        return Err(AppError::Validation("Dates must be YYYY-MM-DD.".into()));
    }
    if from_date > to_date {
        return Err(AppError::Validation(
            "Start date must be on or before end date.".into(),
        ));
    }
    reports::query_report_summary(conn, business_id, from_date, to_date)
}

fn csv_escape(field: &str) -> String {
    if field.contains(',') || field.contains('"') || field.contains('\n') || field.contains('\r') {
        format!("\"{}\"", field.replace('"', "\"\""))
    } else {
        field.to_string()
    }
}

fn csv_row(fields: &[String]) -> String {
    fields
        .iter()
        .map(|f| csv_escape(f))
        .collect::<Vec<_>>()
        .join(",")
}

fn fmt_php_decimal(centavos: Centavos) -> String {
    let neg = centavos < 0;
    let abs = centavos.unsigned_abs();
    let whole = abs / 100;
    let frac = abs % 100;
    if neg {
        format!("-{whole}.{frac:02}")
    } else {
        format!("{whole}.{frac:02}")
    }
}

fn slugify(name: &str) -> String {
    let mut out = String::new();
    for ch in name.chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch.to_ascii_lowercase());
        } else if !out.ends_with('-') && !out.is_empty() {
            out.push('-');
        }
    }
    let trimmed = out.trim_matches('-');
    if trimmed.is_empty() {
        "business".to_string()
    } else {
        trimmed.to_string()
    }
}

pub fn export_business_csv(
    conn: &Connection,
    data_dir: &Path,
    business_id: i64,
    dataset: &str,
    from_date: Option<&str>,
    to_date: Option<&str>,
) -> AppResult<CsvExportResult> {
    let biz_name: String = conn
        .query_row(
            "SELECT name FROM businesses WHERE id = ?1",
            params![business_id],
            |row| row.get(0),
        )
        .map_err(|_| AppError::NotFound("Business not found.".into()))?;

    let from = from_date.unwrap_or("0000-01-01");
    let to = to_date.unwrap_or("9999-12-31");

    let mut lines: Vec<String> = Vec::new();
    let row_count: usize;

    match dataset {
        "sales" => {
            lines.push(csv_row(&[
                "Receipt #".into(),
                "Date".into(),
                "Status".into(),
                "Subtotal".into(),
                "Discount".into(),
                "Total".into(),
                "COGS".into(),
                "Gross Profit".into(),
                "Note".into(),
                "Payment".into(),
                "Customer".into(),
                "Due Date".into(),
                "Paid".into(),
                "Balance".into(),
                "Correction".into(),
            ]));
            let mut stmt = conn.prepare(
                "SELECT s.receipt_no, s.local_date, s.status, s.subtotal_centavos, s.discount_centavos,
                        s.total_centavos, COALESCE(sic.cogs, 0), s.note,
                        s.is_credit, s.customer_name, s.due_date,
                        COALESCE((SELECT SUM(sp.amount_centavos) FROM sale_payments sp WHERE sp.business_id = s.business_id AND sp.sale_id = s.id), 0)
                          + COALESCE((SELECT SUM(cp.amount_centavos) FROM credit_payments cp WHERE cp.business_id = s.business_id AND cp.sale_id = s.id AND cp.status = 'posted'), 0)
                          - CASE WHEN s.is_credit = 1 THEN 0 ELSE s.change_centavos END AS paid,
                        (SELECT s1.receipt_no FROM corrections c JOIN sales s1 ON s1.business_id = c.business_id AND s1.id = c.replacement_id WHERE c.business_id = s.business_id AND c.record_type = 'sale' AND c.original_id = s.id LIMIT 1) AS repl_by,
                        (SELECT s0.receipt_no FROM corrections c JOIN sales s0 ON s0.business_id = c.business_id AND s0.id = c.original_id WHERE c.business_id = s.business_id AND c.record_type = 'sale' AND c.replacement_id = s.id LIMIT 1) AS corr_from
                 FROM sales s
                 LEFT JOIN (
                     SELECT sale_id, SUM(cogs_centavos) AS cogs
                     FROM sale_items
                     WHERE business_id = ?1
                     GROUP BY sale_id
                 ) sic ON sic.sale_id = s.id
                 WHERE s.business_id = ?1 AND s.local_date >= ?2 AND s.local_date <= ?3
                 ORDER BY s.local_date DESC, s.id DESC",
            )?;
            let mut rows = stmt.query(params![business_id, from, to])?;
            let mut n = 0;
            while let Some(r) = rows.next()? {
                let total: i64 = r.get(5)?;
                let cogs: i64 = r.get(6)?;
                lines.push(csv_row(&[
                    r.get::<_, i64>(0)?.to_string(),
                    r.get(1)?,
                    r.get(2)?,
                    fmt_php_decimal(r.get(3)?),
                    fmt_php_decimal(r.get(4)?),
                    fmt_php_decimal(total),
                    fmt_php_decimal(cogs),
                    fmt_php_decimal(total - cogs),
                    r.get::<_, Option<String>>(7)?.unwrap_or_default(),
                    {
                        let credit: i64 = r.get(8)?;
                        let paid: i64 = r.get(11)?;
                        let status: String = r.get(2)?;
                        if credit == 0 {
                            "Paid".to_string()
                        } else if status == "voided" {
                            "Credit (voided)".to_string()
                        } else if total - paid > 0 {
                            "Pending payment".to_string()
                        } else {
                            "Credit (paid)".to_string()
                        }
                    },
                    r.get::<_, Option<String>>(9)?.unwrap_or_default(),
                    r.get::<_, Option<String>>(10)?.unwrap_or_default(),
                    fmt_php_decimal(r.get(11)?),
                    {
                        let credit: i64 = r.get(8)?;
                        let paid: i64 = r.get(11)?;
                        let status: String = r.get(2)?;
                        fmt_php_decimal(if credit == 1 && status == "posted" {
                            (total - paid).max(0)
                        } else {
                            0
                        })
                    },
                ]));
                n += 1;
            }
            row_count = n;
        }
        "credit_payments" => {
            lines.push(csv_row(&[
                "Date".into(),
                "Receipt #".into(),
                "Sale Date".into(),
                "Customer".into(),
                "Account".into(),
                "Amount".into(),
                "Note".into(),
                "Status".into(),
            ]));
            let mut stmt = conn.prepare(
                "SELECT cp.local_date, s.receipt_no, s.local_date, s.customer_name, a.name,
                        cp.amount_centavos, cp.note, cp.status
                 FROM credit_payments cp
                 JOIN sales s ON s.business_id = cp.business_id AND s.id = cp.sale_id
                 JOIN accounts a ON a.business_id = cp.business_id AND a.id = cp.account_id
                 WHERE cp.business_id = ?1 AND cp.local_date >= ?2 AND cp.local_date <= ?3
                 ORDER BY cp.local_date DESC, cp.id DESC",
            )?;
            let mut rows = stmt.query(params![business_id, from, to])?;
            let mut n = 0;
            while let Some(r) = rows.next()? {
                lines.push(csv_row(&[
                    r.get(0)?,
                    r.get::<_, i64>(1)?.to_string(),
                    r.get(2)?,
                    r.get::<_, Option<String>>(3)?.unwrap_or_default(),
                    r.get(4)?,
                    fmt_php_decimal(r.get(5)?),
                    r.get::<_, Option<String>>(6)?.unwrap_or_default(),
                    r.get(7)?,
                ]));
                n += 1;
            }
            row_count = n;
        }
        "sale_items" => {
            lines.push(csv_row(&[
                "Receipt #".into(),
                "Date".into(),
                "Status".into(),
                "Item".into(),
                "Qty".into(),
                "Unit Price".into(),
                "Discount Share".into(),
                "Line Net".into(),
                "Cost".into(),
                "Line Profit".into(),
            ]));
            let mut stmt = conn.prepare(
                "SELECT s.receipt_no, s.local_date, s.status, p.name, si.qty,
                        si.unit_price_centavos, si.discount_share_centavos,
                        (si.line_total_centavos - si.discount_share_centavos), si.cogs_centavos
                 FROM sale_items si
                 JOIN sales s ON s.business_id = si.business_id AND s.id = si.sale_id
                 JOIN products p ON p.business_id = si.business_id AND p.id = si.product_id
                 WHERE s.business_id = ?1 AND s.local_date >= ?2 AND s.local_date <= ?3
                 ORDER BY s.local_date DESC, s.id DESC, si.id ASC",
            )?;
            let mut rows = stmt.query(params![business_id, from, to])?;
            let mut n = 0;
            while let Some(r) = rows.next()? {
                let net: i64 = r.get(7)?;
                let cost: i64 = r.get(8)?;
                lines.push(csv_row(&[
                    r.get::<_, i64>(0)?.to_string(),
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get::<_, i64>(4)?.to_string(),
                    fmt_php_decimal(r.get(5)?),
                    fmt_php_decimal(r.get(6)?),
                    fmt_php_decimal(net),
                    fmt_php_decimal(cost),
                    fmt_php_decimal(net - cost),
                ]));
                n += 1;
            }
            row_count = n;
        }
        "products" => {
            lines.push(csv_row(&[
                "Item".into(),
                "Category".into(),
                "SKU".into(),
                "Unit".into(),
                "Default Price".into(),
                "Stock Qty".into(),
                "Stock Value".into(),
                "Avg Cost".into(),
                "Status".into(),
            ]));
            let mut stmt = conn.prepare(
                "SELECT p.name, c.name, p.sku, p.unit, p.sell_mode, p.default_price_centavos, p.stock_qty, p.stock_value_centavos, CASE WHEN p.deleted_at IS NOT NULL THEN 'deleted' WHEN p.archived_at IS NULL THEN 'active' ELSE 'archived' END
                 FROM products p
                 LEFT JOIN categories c ON c.business_id = p.business_id AND c.id = p.category_id
                 WHERE p.business_id = ?1
                 ORDER BY p.name ASC",
            )?;
            let mut rows = stmt.query(params![business_id])?;
            let mut n = 0;
            while let Some(r) = rows.next()? {
                let sell_mode: String = r.get(4)?;
                let qty: i64 = r.get(6)?;
                let val: i64 = r.get(7)?;
                let avg = average_cost_per_unit_centavos(qty, val, &sell_mode).unwrap_or(0);
                let unit_col = r.get::<_, Option<String>>(3)?.unwrap_or_else(|| {
                    if sell_mode == "kilo" {
                        "kg".to_string()
                    } else {
                        "pcs".to_string()
                    }
                });
                lines.push(csv_row(&[
                    r.get(0)?,
                    r.get::<_, Option<String>>(1)?.unwrap_or_default(),
                    r.get::<_, Option<String>>(2)?.unwrap_or_default(),
                    unit_col,
                    fmt_php_decimal(r.get(5)?),
                    format_qty_csv(qty, &sell_mode),
                    fmt_php_decimal(val),
                    fmt_php_decimal(avg),
                    r.get(8)?,
                ]));
                n += 1;
            }
            row_count = n;
        }
        "stock_movements" => {
            lines.push(csv_row(&[
                "Date".into(),
                "Item".into(),
                "Type".into(),
                "Qty Delta".into(),
                "Cost Delta".into(),
                "Note".into(),
            ]));
            let mut stmt = conn.prepare(
                "SELECT sm.local_date, p.name, p.sell_mode, sm.movement_type, sm.qty_delta, sm.value_delta_centavos, sm.note
                 FROM stock_movements sm
                 JOIN products p ON p.business_id = sm.business_id AND p.id = sm.product_id
                 WHERE sm.business_id = ?1 AND sm.local_date >= ?2 AND sm.local_date <= ?3
                 ORDER BY sm.local_date DESC, sm.id DESC",
            )?;
            let mut rows = stmt.query(params![business_id, from, to])?;
            let mut n = 0;
            while let Some(r) = rows.next()? {
                let sell_mode: String = r.get(2)?;
                let qd: i64 = r.get(4)?;
                let qty_str = if sell_mode == "kilo" {
                    format!("{} kg", format_qty_csv(qd, "kilo"))
                } else {
                    qd.to_string()
                };
                lines.push(csv_row(&[
                    r.get(0)?,
                    r.get(1)?,
                    r.get(3)?,
                    qty_str,
                    fmt_php_decimal(r.get(5)?),
                    r.get::<_, Option<String>>(6)?.unwrap_or_default(),
                ]));
                n += 1;
            }
            row_count = n;
        }
        "money_entries" => {
            lines.push(csv_row(&[
                "Date".into(),
                "Account".into(),
                "Type".into(),
                "Amount".into(),
                "Reference".into(),
            ]));
            let mut stmt = conn.prepare(
                "SELECT m.local_date, a.name, m.entry_type, m.amount_centavos,
                        COALESCE(m.ref_table || '#' || m.ref_id, '')
                 FROM money_entries m
                 JOIN accounts a ON a.business_id = m.business_id AND a.id = m.account_id
                 WHERE m.business_id = ?1 AND m.local_date >= ?2 AND m.local_date <= ?3
                 ORDER BY m.local_date DESC, m.id DESC",
            )?;
            let mut rows = stmt.query(params![business_id, from, to])?;
            let mut n = 0;
            while let Some(r) = rows.next()? {
                lines.push(csv_row(&[
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    fmt_php_decimal(r.get(3)?),
                    r.get(4)?,
                ]));
                n += 1;
            }
            row_count = n;
        }
        "expenses" => {
            lines.push(csv_row(&[
                "Date".into(),
                "Category".into(),
                "Description".into(),
                "Account".into(),
                "Amount".into(),
                "Source".into(),
                "Status".into(),
            ]));
            let mut stmt = conn.prepare(
                "SELECT e.local_date, e.category, e.description, a.name, e.amount_centavos, e.source, e.status
                 FROM expenses e
                 JOIN accounts a ON a.business_id = e.business_id AND a.id = e.account_id
                 WHERE e.business_id = ?1 AND e.local_date >= ?2 AND e.local_date <= ?3
                 ORDER BY e.local_date DESC, e.id DESC",
            )?;
            let mut rows = stmt.query(params![business_id, from, to])?;
            let mut n = 0;
            while let Some(r) = rows.next()? {
                lines.push(csv_row(&[
                    r.get(0)?,
                    r.get::<_, Option<String>>(1)?.unwrap_or_default(),
                    r.get::<_, Option<String>>(2)?.unwrap_or_default(),
                    r.get(3)?,
                    fmt_php_decimal(r.get(4)?),
                    r.get(5)?,
                    r.get(6)?,
                ]));
                n += 1;
            }
            row_count = n;
        }
        "owner_entries" => {
            lines.push(csv_row(&[
                "Date".into(),
                "Direction".into(),
                "Account".into(),
                "Amount".into(),
                "Tag".into(),
                "Note".into(),
                "Status".into(),
            ]));
            let mut stmt = conn.prepare(
                "SELECT o.local_date, o.direction, a.name, o.amount_centavos, o.tag, o.note, o.status
                 FROM owner_entries o
                 JOIN accounts a ON a.business_id = o.business_id AND a.id = o.account_id
                 WHERE o.business_id = ?1 AND o.local_date >= ?2 AND o.local_date <= ?3
                 ORDER BY o.local_date DESC, o.id DESC",
            )?;
            let mut rows = stmt.query(params![business_id, from, to])?;
            let mut n = 0;
            while let Some(r) = rows.next()? {
                lines.push(csv_row(&[
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    fmt_php_decimal(r.get(3)?),
                    r.get::<_, Option<String>>(4)?.unwrap_or_default(),
                    r.get::<_, Option<String>>(5)?.unwrap_or_default(),
                    r.get(6)?,
                ]));
                n += 1;
            }
            row_count = n;
        }
        "stock_ins" => {
            lines.push(csv_row(&[
                "Date".into(),
                "Account".into(),
                "Lines Total".into(),
                "Shipping".into(),
                "Total".into(),
                "Supplier / Note".into(),
                "Status".into(),
            ]));
            let mut stmt = conn.prepare(
                "SELECT si.local_date,
                        CASE WHEN si.is_opening = 1 THEN 'Opening stock (no payment)' ELSE a.name END,
                        si.lines_total_centavos, si.shipping_centavos,
                        si.total_centavos, si.supplier_note, si.status
                 FROM stock_ins si
                 LEFT JOIN accounts a ON a.business_id = si.business_id AND a.id = si.account_id
                 WHERE si.business_id = ?1 AND si.local_date >= ?2 AND si.local_date <= ?3
                 ORDER BY si.local_date DESC, si.id DESC",
            )?;
            let mut rows = stmt.query(params![business_id, from, to])?;
            let mut n = 0;
            while let Some(r) = rows.next()? {
                lines.push(csv_row(&[
                    r.get(0)?,
                    r.get(1)?,
                    fmt_php_decimal(r.get(2)?),
                    fmt_php_decimal(r.get(3)?),
                    fmt_php_decimal(r.get(4)?),
                    r.get::<_, Option<String>>(5)?.unwrap_or_default(),
                    r.get(6)?,
                ]));
                n += 1;
            }
            row_count = n;
        }
        "report_summary" => {
            let summary = reports::query_report_summary(conn, business_id, from, to)?;
            lines.push(csv_row(&["Metric".into(), "Value".into()]));
            let rows_data = vec![
                (
                    "Period",
                    format!("{} to {}", summary.from_date, summary.to_date),
                ),
                ("Sales Count", summary.sales_count.to_string()),
                ("Total Sales", fmt_php_decimal(summary.sales_total_centavos)),
                ("Cost of Goods Sold", fmt_php_decimal(summary.cogs_centavos)),
                (
                    "Gross Profit",
                    fmt_php_decimal(summary.gross_profit_centavos),
                ),
                ("Expenses", fmt_php_decimal(summary.expenses_centavos)),
                (
                    "Damaged / Lost",
                    fmt_php_decimal(summary.damaged_lost_centavos),
                ),
                (
                    "Net Profit (Tubo)",
                    fmt_php_decimal(summary.net_profit_centavos),
                ),
                (
                    "Stock Buys (non-profit)",
                    fmt_php_decimal(summary.stock_buys_centavos),
                ),
                (
                    "Owner Withdrawals (non-profit)",
                    fmt_php_decimal(summary.owner_withdrawals_centavos),
                ),
                (
                    "Owner Contributions (non-profit)",
                    fmt_php_decimal(summary.owner_contributions_centavos),
                ),
                (
                    "Transfers (non-profit)",
                    fmt_php_decimal(summary.transfers_total_centavos),
                ),
                (
                    "Transfer Fees (included in Expenses)",
                    fmt_php_decimal(summary.transfer_fees_centavos),
                ),
            ];
            row_count = rows_data.len();
            for (k, v) in rows_data {
                lines.push(csv_row(&[k.to_string(), v]));
            }
        }
        other => {
            return Err(AppError::Validation(format!(
                "Unknown export dataset: {other}"
            )));
        }
    }

    // UTF-8 BOM + CRLF for Excel / Sheets compatibility
    let mut csv_text = String::from("﻿");
    csv_text.push_str(&lines.join("\r\n"));
    csv_text.push_str("\r\n");

    let export_dir = data_dir.join("exports");
    fs::create_dir_all(&export_dir)?;
    let ts = Local::now().format("%Y%m%d-%H%M%S");
    let file_name = format!("{}-{}-{}.csv", slugify(&biz_name), dataset, ts);
    let file_path = export_dir.join(&file_name);
    fs::write(&file_path, csv_text.as_bytes())?;

    Ok(CsvExportResult {
        file_path: file_path.to_string_lossy().to_string(),
        file_name,
        row_count,
        csv_text,
    })
}
