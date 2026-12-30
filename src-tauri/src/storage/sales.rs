use crate::domain::money::Centavos;
use crate::error::AppResult;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaleSummary {
    pub id: i64,
    pub business_id: i64,
    pub receipt_no: i64,
    pub total_centavos: Centavos,
    pub discount_centavos: Centavos,
    pub cogs_centavos: Centavos,
    pub profit_centavos: Centavos,
    pub item_count: i64,
    pub items_preview: String,
    pub note: Option<String>,
    pub occurred_at: String,
    pub local_date: String,
    pub status: String,
    pub is_credit: bool,
    pub customer_name: Option<String>,
    /// Amount still owed on a posted credit sale (0 otherwise).
    pub balance_centavos: Centavos,
    pub corrected_from_receipt_no: Option<i64>,
    pub replaced_by_receipt_no: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaleItemDetail {
    pub id: i64,
    pub product_id: i64,
    pub product_name: String,
    pub sell_mode: String,
    pub entered_by_amount: bool,
    pub qty: i64,
    pub unit_price_centavos: Centavos,
    pub line_total_centavos: Centavos,
    pub discount_share_centavos: Centavos,
    pub cogs_centavos: Centavos,
    pub profit_centavos: Centavos,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SalePaymentDetail {
    pub account_id: i64,
    pub account_name: String,
    pub amount_centavos: Centavos,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountNetEffect {
    pub account_id: i64,
    pub account_name: String,
    pub net_centavos: Centavos,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaleDetail {
    pub id: i64,
    pub business_id: i64,
    pub receipt_no: i64,
    pub subtotal_centavos: Centavos,
    pub discount_centavos: Centavos,
    pub total_centavos: Centavos,
    pub cogs_centavos: Centavos,
    pub profit_centavos: Centavos,
    pub change_centavos: Centavos,
    pub change_account_id: Option<i64>,
    pub change_account_name: Option<String>,
    pub note: Option<String>,
    pub occurred_at: String,
    pub local_date: String,
    pub status: String,
    pub voided_at: Option<String>,
    pub void_reason: Option<String>,
    pub items: Vec<SaleItemDetail>,
    pub payments: Vec<SalePaymentDetail>,
    pub account_effects: Vec<AccountNetEffect>,
    pub receipt_text: String,
    pub is_credit: bool,
    pub customer_name: Option<String>,
    pub due_date: Option<String>,
    /// Down payment plus later collections.
    pub paid_centavos: Centavos,
    /// Still owed. 0 when fully paid or voided.
    pub balance_centavos: Centavos,
    pub collections: Vec<CreditPaymentDetail>,
    pub corrected_from_receipt_no: Option<i64>,
    pub replaced_by_sale_id: Option<i64>,
    pub replaced_by_receipt_no: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreditPaymentDetail {
    pub id: i64,
    pub account_id: i64,
    pub account_name: String,
    pub amount_centavos: Centavos,
    pub note: Option<String>,
    pub occurred_at: String,
    pub local_date: String,
    pub status: String,
}

pub fn list_sales(
    conn: &Connection,
    business_id: i64,
    search: Option<&str>,
    month: Option<&str>,
    limit: i64,
    offset: i64,
    include_replaced: bool,
) -> AppResult<Vec<SaleSummary>> {
    let month_prefix = month
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| format!("{s}%"));
    let search_pat = search
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| format!("%{}%", s.to_lowercase()));

    let mut stmt = conn.prepare(
        "SELECT s.id, s.business_id, s.receipt_no, s.total_centavos, s.discount_centavos,
                COALESCE(SUM(si.cogs_centavos), 0) AS cogs,
                COUNT(si.id) AS item_count,
                COALESCE(GROUP_CONCAT(p.name, ', '), '') AS preview,
                s.note, s.occurred_at, s.local_date, s.status,
                s.is_credit, s.customer_name,
                CASE WHEN s.is_credit = 1 AND s.status = 'posted' THEN
                  s.total_centavos
                  - COALESCE((SELECT SUM(sp.amount_centavos) FROM sale_payments sp WHERE sp.business_id = s.business_id AND sp.sale_id = s.id), 0)
                  - COALESCE((SELECT SUM(cp.amount_centavos) FROM credit_payments cp WHERE cp.business_id = s.business_id AND cp.sale_id = s.id AND cp.status = 'posted'), 0)
                ELSE 0 END AS balance,
                (SELECT s0.receipt_no FROM corrections c JOIN sales s0 ON s0.business_id = c.business_id AND s0.id = c.original_id WHERE c.business_id = s.business_id AND c.record_type = 'sale' AND c.replacement_id = s.id LIMIT 1) AS corr_from,
                (SELECT s1.receipt_no FROM corrections c JOIN sales s1 ON s1.business_id = c.business_id AND s1.id = c.replacement_id WHERE c.business_id = s.business_id AND c.record_type = 'sale' AND c.original_id = s.id LIMIT 1) AS repl_by
         FROM sales s
         LEFT JOIN sale_items si ON si.business_id = s.business_id AND si.sale_id = s.id
         LEFT JOIN products p ON p.business_id = si.business_id AND p.id = si.product_id
         WHERE s.business_id = ?1
           AND (?2 IS NULL OR s.local_date LIKE ?2)
           AND (?6 = 1 OR NOT EXISTS (SELECT 1 FROM corrections c WHERE c.business_id = s.business_id AND c.record_type = 'sale' AND c.original_id = s.id))
         GROUP BY s.id
         HAVING (?3 IS NULL
                 OR lower(COALESCE(s.note, '')) LIKE ?3
                 OR lower(COALESCE(GROUP_CONCAT(p.name, ', '), '')) LIKE ?3
                 OR CAST(s.receipt_no AS TEXT) LIKE ?3)
         ORDER BY s.local_date DESC, s.occurred_at DESC, s.id DESC
         LIMIT ?4 OFFSET ?5",
    )?;

    let rows = stmt.query_map(
        params![
            business_id,
            month_prefix,
            search_pat,
            limit,
            offset,
            include_replaced as i64
        ],
        |row| {
            let total: i64 = row.get(3)?;
            let cogs: i64 = row.get(5)?;
            Ok(SaleSummary {
                id: row.get(0)?,
                business_id: row.get(1)?,
                receipt_no: row.get(2)?,
                total_centavos: total,
                discount_centavos: row.get(4)?,
                cogs_centavos: cogs,
                profit_centavos: total - cogs,
                item_count: row.get(6)?,
                items_preview: row.get(7)?,
                note: row.get(8)?,
                occurred_at: row.get(9)?,
                local_date: row.get(10)?,
                status: row.get(11)?,
                is_credit: row.get::<_, i64>(12)? == 1,
                customer_name: row.get(13)?,
                balance_centavos: row.get(14)?,
                corrected_from_receipt_no: row.get(15)?,
                replaced_by_receipt_no: row.get(16)?,
            })
        },
    )?;

    let mut out = Vec::new();
    for r in rows {
        out.push(r?);
    }
    Ok(out)
}

pub fn list_sale_months(conn: &Connection, business_id: i64) -> AppResult<Vec<String>> {
    let mut stmt = conn.prepare(
        "SELECT DISTINCT substr(local_date, 1, 7) AS ym
         FROM sales
         WHERE business_id = ?1
         ORDER BY ym DESC",
    )?;
    let rows = stmt.query_map(params![business_id], |row| row.get::<_, String>(0))?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r?);
    }
    Ok(out)
}

pub struct SaleHeaderRow {
    pub id: i64,
    pub receipt_no: i64,
    pub subtotal_centavos: i64,
    pub discount_centavos: i64,
    pub total_centavos: i64,
    pub change_centavos: i64,
    pub change_account_id: Option<i64>,
    pub change_account_name: Option<String>,
    pub note: Option<String>,
    pub occurred_at: String,
    pub local_date: String,
    pub status: String,
    pub voided_at: Option<String>,
    pub void_reason: Option<String>,
}

pub fn find_sale_header(
    conn: &Connection,
    business_id: i64,
    sale_id: i64,
) -> AppResult<Option<SaleHeaderRow>> {
    conn.query_row(
        "SELECT s.id, s.receipt_no, s.subtotal_centavos, s.discount_centavos, s.total_centavos,
                s.change_centavos, s.change_account_id, ca.name,
                s.note, s.occurred_at, s.local_date, s.status, s.voided_at, s.void_reason
         FROM sales s
         LEFT JOIN accounts ca ON ca.business_id = s.business_id AND ca.id = s.change_account_id
         WHERE s.business_id = ?1 AND s.id = ?2",
        params![business_id, sale_id],
        |row| {
            Ok(SaleHeaderRow {
                id: row.get(0)?,
                receipt_no: row.get(1)?,
                subtotal_centavos: row.get(2)?,
                discount_centavos: row.get(3)?,
                total_centavos: row.get(4)?,
                change_centavos: row.get(5)?,
                change_account_id: row.get(6)?,
                change_account_name: row.get(7)?,
                note: row.get(8)?,
                occurred_at: row.get(9)?,
                local_date: row.get(10)?,
                status: row.get(11)?,
                voided_at: row.get(12)?,
                void_reason: row.get(13)?,
            })
        },
    )
    .optional()
    .map_err(Into::into)
}
