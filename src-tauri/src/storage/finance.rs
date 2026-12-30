use crate::domain::money::Centavos;
use crate::error::AppResult;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StockInLineDetail {
    pub id: i64,
    pub product_id: i64,
    pub product_name: String,
    pub sell_mode: String,
    pub qty: i64,
    pub line_amount_centavos: Centavos,
    pub shipping_share_centavos: Centavos,
    pub landed_cost_centavos: Centavos,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StockInDetail {
    pub id: i64,
    pub business_id: i64,
    pub account_id: i64,
    pub account_name: String,
    /// True for opening / initial stock that did not deduct money.
    pub is_opening: bool,
    pub shipping_centavos: Centavos,
    pub lines_total_centavos: Centavos,
    pub total_centavos: Centavos,
    pub supplier_note: Option<String>,
    pub occurred_at: String,
    pub local_date: String,
    pub status: String,
    pub voided_at: Option<String>,
    pub void_reason: Option<String>,
    pub lines: Vec<StockInLineDetail>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExpenseRecord {
    pub id: i64,
    pub business_id: i64,
    pub category: Option<String>,
    pub description: Option<String>,
    pub amount_centavos: Centavos,
    pub account_id: i64,
    pub account_name: String,
    pub source: String,
    pub transfer_id: Option<i64>,
    pub occurred_at: String,
    pub local_date: String,
    pub status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OwnerEntryRecord {
    pub id: i64,
    pub business_id: i64,
    pub direction: String,
    pub account_id: i64,
    pub account_name: String,
    pub amount_centavos: Centavos,
    pub tag: Option<String>,
    pub note: Option<String>,
    pub occurred_at: String,
    pub local_date: String,
    pub status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferRecord {
    pub id: i64,
    pub business_id: i64,
    pub from_account_id: i64,
    pub from_account_name: String,
    pub to_account_id: i64,
    pub to_account_name: String,
    pub amount_centavos: Centavos,
    pub fee_centavos: Centavos,
    pub note: Option<String>,
    pub occurred_at: String,
    pub local_date: String,
    pub status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MoneyHistoryItem {
    pub id: i64,
    pub account_id: i64,
    pub account_name: String,
    pub amount_centavos: Centavos,
    pub entry_type: String,
    pub ref_table: Option<String>,
    pub ref_id: Option<i64>,
    pub summary: String,
    pub occurred_at: String,
    pub local_date: String,
}

pub fn list_expenses(
    conn: &Connection,
    business_id: i64,
    limit: i64,
) -> AppResult<Vec<ExpenseRecord>> {
    let mut stmt = conn.prepare(
        "SELECT e.id, e.business_id, e.category, e.description, e.amount_centavos,
                e.account_id, a.name, e.source, e.transfer_id,
                e.occurred_at, e.local_date, e.status
         FROM expenses e
         JOIN accounts a ON a.business_id = e.business_id AND a.id = e.account_id
         WHERE e.business_id = ?1
         ORDER BY e.occurred_at DESC, e.id DESC
         LIMIT ?2",
    )?;
    let rows = stmt.query_map(params![business_id, limit], |row| {
        Ok(ExpenseRecord {
            id: row.get(0)?,
            business_id: row.get(1)?,
            category: row.get(2)?,
            description: row.get(3)?,
            amount_centavos: row.get(4)?,
            account_id: row.get(5)?,
            account_name: row.get(6)?,
            source: row.get(7)?,
            transfer_id: row.get(8)?,
            occurred_at: row.get(9)?,
            local_date: row.get(10)?,
            status: row.get(11)?,
        })
    })?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r?);
    }
    Ok(out)
}

pub fn list_owner_entries(
    conn: &Connection,
    business_id: i64,
    limit: i64,
) -> AppResult<Vec<OwnerEntryRecord>> {
    let mut stmt = conn.prepare(
        "SELECT o.id, o.business_id, o.direction, o.account_id, a.name,
                o.amount_centavos, o.tag, o.note, o.occurred_at, o.local_date, o.status
         FROM owner_entries o
         JOIN accounts a ON a.business_id = o.business_id AND a.id = o.account_id
         WHERE o.business_id = ?1
         ORDER BY o.occurred_at DESC, o.id DESC
         LIMIT ?2",
    )?;
    let rows = stmt.query_map(params![business_id, limit], |row| {
        Ok(OwnerEntryRecord {
            id: row.get(0)?,
            business_id: row.get(1)?,
            direction: row.get(2)?,
            account_id: row.get(3)?,
            account_name: row.get(4)?,
            amount_centavos: row.get(5)?,
            tag: row.get(6)?,
            note: row.get(7)?,
            occurred_at: row.get(8)?,
            local_date: row.get(9)?,
            status: row.get(10)?,
        })
    })?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r?);
    }
    Ok(out)
}

pub fn list_transfers(
    conn: &Connection,
    business_id: i64,
    limit: i64,
) -> AppResult<Vec<TransferRecord>> {
    let mut stmt = conn.prepare(
        "SELECT t.id, t.business_id, t.from_account_id, fa.name, t.to_account_id, ta.name,
                t.amount_centavos, t.fee_centavos, t.note, t.occurred_at, t.local_date, t.status
         FROM transfers t
         JOIN accounts fa ON fa.business_id = t.business_id AND fa.id = t.from_account_id
         JOIN accounts ta ON ta.business_id = t.business_id AND ta.id = t.to_account_id
         WHERE t.business_id = ?1
         ORDER BY t.occurred_at DESC, t.id DESC
         LIMIT ?2",
    )?;
    let rows = stmt.query_map(params![business_id, limit], |row| {
        Ok(TransferRecord {
            id: row.get(0)?,
            business_id: row.get(1)?,
            from_account_id: row.get(2)?,
            from_account_name: row.get(3)?,
            to_account_id: row.get(4)?,
            to_account_name: row.get(5)?,
            amount_centavos: row.get(6)?,
            fee_centavos: row.get(7)?,
            note: row.get(8)?,
            occurred_at: row.get(9)?,
            local_date: row.get(10)?,
            status: row.get(11)?,
        })
    })?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r?);
    }
    Ok(out)
}

pub fn list_money_history(
    conn: &Connection,
    business_id: i64,
    account_id: Option<i64>,
    limit: i64,
) -> AppResult<Vec<MoneyHistoryItem>> {
    let mut stmt = conn.prepare(
        "SELECT m.id, m.account_id, a.name, m.amount_centavos, m.entry_type,
                m.ref_table, m.ref_id, m.occurred_at, m.local_date,
                CASE m.ref_table
                    WHEN 'sales' THEN COALESCE(
                        (SELECT 'Sale #' || s.receipt_no FROM sales s WHERE s.business_id = m.business_id AND s.id = m.ref_id),
                        'Sale'
                    )
                    WHEN 'stock_ins' THEN (
                        SELECT 'Stock buy (' || COUNT(sl.id) || ' products)'
                        FROM stock_in_lines sl
                        WHERE sl.business_id = m.business_id AND sl.stock_in_id = m.ref_id
                    )
                    WHEN 'expenses' THEN COALESCE(
                        (SELECT COALESCE(e.category, 'Expense') || CASE WHEN e.description IS NOT NULL THEN ': ' || e.description ELSE '' END FROM expenses e WHERE e.business_id = m.business_id AND e.id = m.ref_id),
                        'Expense'
                    )
                    WHEN 'owner_entries' THEN COALESCE(
                        (SELECT CASE WHEN o.direction = 'withdrawal' THEN 'Owner withdrawal' ELSE 'Owner contribution' END || CASE WHEN o.tag IS NOT NULL THEN ' (' || o.tag || ')' ELSE '' END FROM owner_entries o WHERE o.business_id = m.business_id AND o.id = m.ref_id),
                        'Owner money'
                    )
                    WHEN 'transfers' THEN COALESCE(
                        (SELECT CASE WHEN m.entry_type = 'transfer_fee' THEN 'Transfer fee' ELSE 'Transfer' END || CASE WHEN t.note IS NOT NULL THEN ': ' || t.note ELSE '' END FROM transfers t WHERE t.business_id = m.business_id AND t.id = m.ref_id),
                        'Transfer'
                    )
                    WHEN 'adjustments' THEN COALESCE(
                        (SELECT 'Balance adjust: ' || adj.reason FROM adjustments adj WHERE adj.business_id = m.business_id AND adj.id = m.ref_id),
                        'Balance adjustment'
                    )
                    ELSE m.entry_type
                END AS summary
         FROM money_entries m
         JOIN accounts a ON a.business_id = m.business_id AND a.id = m.account_id
         WHERE m.business_id = ?1
           AND (?2 IS NULL OR m.account_id = ?2)
         ORDER BY m.occurred_at DESC, m.id DESC
         LIMIT ?3",
    )?;
    let rows = stmt.query_map(params![business_id, account_id, limit], |row| {
        Ok(MoneyHistoryItem {
            id: row.get(0)?,
            account_id: row.get(1)?,
            account_name: row.get(2)?,
            amount_centavos: row.get(3)?,
            entry_type: row.get(4)?,
            ref_table: row.get(5)?,
            ref_id: row.get(6)?,
            occurred_at: row.get(7)?,
            local_date: row.get(8)?,
            summary: row.get(9)?,
        })
    })?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r?);
    }
    Ok(out)
}

pub fn find_stock_in_detail(
    conn: &Connection,
    business_id: i64,
    stock_in_id: i64,
) -> AppResult<Option<StockInDetail>> {
    let hdr = conn
        .query_row(
            "SELECT si.id, si.business_id, si.account_id,
                    CASE WHEN si.is_opening = 1 THEN 'Opening stock (no payment)' ELSE a.name END,
                    si.shipping_centavos, si.lines_total_centavos, si.total_centavos,
                    si.supplier_note, si.occurred_at, si.local_date,
                    si.status, si.voided_at, si.void_reason, si.is_opening
             FROM stock_ins si
             LEFT JOIN accounts a ON a.business_id = si.business_id AND a.id = si.account_id
             WHERE si.business_id = ?1 AND si.id = ?2",
            params![business_id, stock_in_id],
            |row| {
                Ok(StockInDetail {
                    id: row.get(0)?,
                    business_id: row.get(1)?,
                    account_id: row.get(2)?,
                    account_name: row.get::<_, Option<String>>(3)?.unwrap_or_default(),
                    is_opening: row.get::<_, i64>(13)? == 1,
                    shipping_centavos: row.get(4)?,
                    lines_total_centavos: row.get(5)?,
                    total_centavos: row.get(6)?,
                    supplier_note: row.get(7)?,
                    occurred_at: row.get(8)?,
                    local_date: row.get(9)?,
                    status: row.get(10)?,
                    voided_at: row.get(11)?,
                    void_reason: row.get(12)?,
                    lines: Vec::new(),
                })
            },
        )
        .optional()?;

    let Some(mut detail) = hdr else {
        return Ok(None);
    };

    let mut stmt = conn.prepare(
        "SELECT l.id, l.product_id, p.name, p.sell_mode, l.qty, l.line_amount_centavos,
                l.shipping_share_centavos, l.landed_cost_centavos
         FROM stock_in_lines l
         JOIN products p ON p.business_id = l.business_id AND p.id = l.product_id
         WHERE l.business_id = ?1 AND l.stock_in_id = ?2
         ORDER BY l.id ASC",
    )?;
    let rows = stmt.query_map(params![business_id, stock_in_id], |row| {
        Ok(StockInLineDetail {
            id: row.get(0)?,
            product_id: row.get(1)?,
            product_name: row.get(2)?,
            sell_mode: row.get(3)?,
            qty: row.get(4)?,
            line_amount_centavos: row.get(5)?,
            shipping_share_centavos: row.get(6)?,
            landed_cost_centavos: row.get(7)?,
        })
    })?;
    for r in rows {
        detail.lines.push(r?);
    }
    Ok(Some(detail))
}
