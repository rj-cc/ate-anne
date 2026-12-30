use crate::domain::money::Centavos;
use crate::error::AppResult;
use crate::storage::business::Account;
use crate::storage::sales::SaleSummary;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DashboardSummary {
    pub today_date: String,
    pub month_prefix: String,
    pub today_sales_centavos: Centavos,
    pub today_sales_count: i64,
    pub month_sales_centavos: Centavos,
    pub month_sales_count: i64,
    pub month_cogs_centavos: Centavos,
    pub month_expenses_centavos: Centavos,
    pub month_damaged_lost_centavos: Centavos,
    pub month_net_profit_centavos: Centavos,
    pub balances: Vec<Account>,
    pub total_balance_centavos: Centavos,
    pub low_stock_count: i64,
    pub out_of_stock_count: i64,
    pub inventory_value_centavos: Centavos,
    pub recent_sales: Vec<SaleSummary>,
    pub last_backup_at: Option<String>,
    pub backup_overdue: bool,
    /// Net money from sales that entered accounts today (by the date the money arrived).
    pub today_received_centavos: Centavos,
    pub month_received_centavos: Centavos,
    /// Total still owed by customers on posted credit (utang) sales, all dates.
    pub pending_payments_centavos: Centavos,
    pub pending_payments_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PeriodSalesRow {
    pub label: String,
    pub sales_centavos: Centavos,
    pub cogs_centavos: Centavos,
    pub gross_profit_centavos: Centavos,
    pub count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BestSellerRow {
    pub product_id: i64,
    pub product_name: String,
    pub sell_mode: String,
    pub qty_sold: i64,
    pub revenue_centavos: Centavos,
    pub profit_centavos: Centavos,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PaymentMethodRow {
    pub account_id: i64,
    pub account_name: String,
    pub payment_in_centavos: Centavos,
    pub change_out_centavos: Centavos,
    pub net_centavos: Centavos,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportSummary {
    pub from_date: String,
    pub to_date: String,
    pub sales_total_centavos: Centavos,
    pub sales_count: i64,
    pub cogs_centavos: Centavos,
    pub gross_profit_centavos: Centavos,
    pub expenses_centavos: Centavos,
    pub damaged_lost_centavos: Centavos,
    pub net_profit_centavos: Centavos,
    pub stock_buys_centavos: Centavos,
    pub owner_withdrawals_centavos: Centavos,
    pub owner_contributions_centavos: Centavos,
    pub transfers_total_centavos: Centavos,
    pub transfer_fees_centavos: Centavos,
    /// Net money from sales that entered accounts in the period (by the date the money arrived).
    pub received_centavos: Centavos,
    /// Credit (utang) sales in the period that are still unpaid, in part or in full.
    pub credit_sales_centavos: Centavos,
    /// Still owed on credit sales made in the period.
    pub credit_unpaid_centavos: Centavos,
    pub daily_sales: Vec<PeriodSalesRow>,
    pub monthly_sales: Vec<PeriodSalesRow>,
    pub best_sellers: Vec<BestSellerRow>,
    pub sales_by_payment_method: Vec<PaymentMethodRow>,
}

/// Net sales money that arrived in accounts between two dates (inclusive), by the
/// date the money arrived. Voided sales are excluded, so their reversals are too.
fn received_between(conn: &Connection, business_id: i64, from: &str, to: &str) -> AppResult<i64> {
    Ok(conn.query_row(
        "SELECT COALESCE(SUM(m.amount_centavos), 0)
         FROM money_entries m
         JOIN sales s ON m.ref_table = 'sales' AND s.business_id = m.business_id AND s.id = m.ref_id
         WHERE m.business_id = ?1 AND s.status = 'posted'
           AND m.entry_type IN ('sale_payment', 'sale_change')
           AND m.local_date >= ?2 AND m.local_date <= ?3",
        params![business_id, from, to],
        |row| row.get(0),
    )?)
}

const OWED_SQL: &str = "s.total_centavos
    - COALESCE((SELECT SUM(sp.amount_centavos) FROM sale_payments sp WHERE sp.business_id = s.business_id AND sp.sale_id = s.id), 0)
    - COALESCE((SELECT SUM(cp.amount_centavos) FROM credit_payments cp WHERE cp.business_id = s.business_id AND cp.sale_id = s.id AND cp.status = 'posted'), 0)";

pub fn query_dashboard_summary(
    conn: &Connection,
    business_id: i64,
    today_date: &str,
    month_prefix: &str,
) -> AppResult<DashboardSummary> {
    let month_start = format!("{month_prefix}-01");
    let month_end = format!("{month_prefix}-31");

    let (today_sales_centavos, today_sales_count): (i64, i64) = conn.query_row(
        "SELECT COALESCE(SUM(total_centavos), 0), COUNT(*)
         FROM sales
         WHERE business_id = ?1 AND status = 'posted' AND local_date = ?2",
        params![business_id, today_date],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;

    let (month_sales_centavos, month_sales_count): (i64, i64) = conn.query_row(
        "SELECT COALESCE(SUM(total_centavos), 0), COUNT(*)
         FROM sales
         WHERE business_id = ?1 AND status = 'posted'
           AND local_date >= ?2 AND local_date <= ?3",
        params![business_id, month_start, month_end],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    let month_cogs_centavos: i64 = conn.query_row(
        "SELECT COALESCE(SUM(si.cogs_centavos), 0)
         FROM sale_items si
         JOIN sales s ON s.business_id = si.business_id AND s.id = si.sale_id
         WHERE s.business_id = ?1 AND s.status = 'posted'
           AND s.local_date >= ?2 AND s.local_date <= ?3",
        params![business_id, month_start, month_end],
        |row| row.get(0),
    )?;

    let month_expenses_centavos: i64 = conn.query_row(
        "SELECT COALESCE(SUM(amount_centavos), 0)
         FROM expenses
         WHERE business_id = ?1 AND status = 'posted'
           AND local_date >= ?2 AND local_date <= ?3",
        params![business_id, month_start, month_end],
        |row| row.get(0),
    )?;

    let month_damaged_lost_centavos: i64 = conn.query_row(
        "SELECT COALESCE(SUM(CASE
            WHEN movement_type = 'damaged_lost' THEN -value_delta_centavos
            WHEN movement_type = 'damaged_lost_reversal' THEN -value_delta_centavos
            ELSE 0
         END), 0)
         FROM stock_movements
         WHERE business_id = ?1
           AND movement_type IN ('damaged_lost', 'damaged_lost_reversal')
           AND local_date >= ?2 AND local_date <= ?3",
        params![business_id, month_start, month_end],
        |row| row.get(0),
    )?;

    let month_net_profit_centavos = month_sales_centavos
        - month_cogs_centavos
        - month_expenses_centavos
        - month_damaged_lost_centavos;

    let balances = crate::storage::business::list_accounts(conn, business_id)?;
    let total_balance_centavos = balances.iter().map(|a| a.balance_centavos).sum();

    let (default_threshold, default_kilo_threshold): (i64, i64) = conn
        .query_row(
            "SELECT low_stock_default, low_stock_kilo_default FROM business_settings WHERE business_id = ?1",
            params![business_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()?
        .unwrap_or((0, 0));

    let (out_of_stock_count, low_stock_count, inventory_value_centavos): (i64, i64, i64) = conn
        .query_row(
            "SELECT
                COALESCE(SUM(CASE WHEN stock_qty <= 0 THEN 1 ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN stock_qty > 0 AND stock_qty <= COALESCE(low_stock_threshold, CASE WHEN sell_mode = 'kilo' THEN ?3 ELSE ?2 END) THEN 1 ELSE 0 END), 0),
                COALESCE(SUM(stock_value_centavos), 0)
             FROM products
             WHERE business_id = ?1 AND archived_at IS NULL AND deleted_at IS NULL",
            params![business_id, default_threshold, default_kilo_threshold],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )?;

    let recent_sales =
        crate::storage::sales::list_sales(conn, business_id, None, None, 5, 0, false)?;

    let last_backup_at: Option<String> = conn
        .query_row(
            "SELECT created_at FROM backup_log ORDER BY id DESC LIMIT 1",
            [],
            |row| row.get(0),
        )
        .optional()?;

    let has_any_tx: i64 = conn.query_row(
        "SELECT (SELECT COUNT(*) FROM sales WHERE business_id = ?1)
              + (SELECT COUNT(*) FROM stock_ins WHERE business_id = ?1)
              + (SELECT COUNT(*) FROM expenses WHERE business_id = ?1)",
        params![business_id],
        |row| row.get(0),
    )?;

    let backup_overdue = if has_any_tx == 0 {
        false
    } else if let Some(ref last) = last_backup_at {
        // Compare ISO date prefix against 7 days ago
        let last_date = last.get(0..10).unwrap_or("");
        let overdue: i64 = conn
            .query_row(
                "SELECT CASE WHEN julianday(?1) - julianday(?2) >= 7.0 THEN 1 ELSE 0 END",
                params![today_date, last_date],
                |row| row.get(0),
            )
            .unwrap_or(0);
        overdue == 1
    } else {
        true
    };

    let today_received_centavos = received_between(conn, business_id, today_date, today_date)?;
    let month_start = format!("{month_prefix}-01");
    let month_received_centavos = received_between(conn, business_id, &month_start, today_date)?;
    let (pending_payments_centavos, pending_payments_count): (i64, i64) = conn.query_row(
        &format!(
            "SELECT COALESCE(SUM(owed), 0), COUNT(*) FROM (
               SELECT {OWED_SQL} AS owed FROM sales s
               WHERE s.business_id = ?1 AND s.is_credit = 1 AND s.status = 'posted'
             ) WHERE owed > 0"
        ),
        params![business_id],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;

    Ok(DashboardSummary {
        today_date: today_date.to_string(),
        month_prefix: month_prefix.to_string(),
        today_sales_centavos,
        today_sales_count,
        month_sales_centavos,
        month_sales_count,
        month_cogs_centavos,
        month_expenses_centavos,
        month_damaged_lost_centavos,
        month_net_profit_centavos,
        balances,
        total_balance_centavos,
        low_stock_count,
        out_of_stock_count,
        inventory_value_centavos,
        recent_sales,
        last_backup_at,
        backup_overdue,
        today_received_centavos,
        month_received_centavos,
        pending_payments_centavos,
        pending_payments_count,
    })
}

pub fn query_report_summary(
    conn: &Connection,
    business_id: i64,
    from_date: &str,
    to_date: &str,
) -> AppResult<ReportSummary> {
    let (sales_total_centavos, sales_count): (i64, i64) = conn.query_row(
        "SELECT COALESCE(SUM(total_centavos), 0), COUNT(*)
         FROM sales
         WHERE business_id = ?1 AND status = 'posted'
           AND local_date >= ?2 AND local_date <= ?3",
        params![business_id, from_date, to_date],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    let cogs_centavos: i64 = conn.query_row(
        "SELECT COALESCE(SUM(si.cogs_centavos), 0)
         FROM sale_items si
         JOIN sales s ON s.business_id = si.business_id AND s.id = si.sale_id
         WHERE s.business_id = ?1 AND s.status = 'posted'
           AND s.local_date >= ?2 AND s.local_date <= ?3",
        params![business_id, from_date, to_date],
        |row| row.get(0),
    )?;

    let gross_profit_centavos = sales_total_centavos - cogs_centavos;

    let expenses_centavos: i64 = conn.query_row(
        "SELECT COALESCE(SUM(amount_centavos), 0)
         FROM expenses
         WHERE business_id = ?1 AND status = 'posted'
           AND local_date >= ?2 AND local_date <= ?3",
        params![business_id, from_date, to_date],
        |row| row.get(0),
    )?;

    let damaged_lost_centavos: i64 = conn.query_row(
        "SELECT COALESCE(SUM(-value_delta_centavos), 0)
         FROM stock_movements
         WHERE business_id = ?1
           AND movement_type IN ('damaged_lost', 'damaged_lost_reversal')
           AND local_date >= ?2 AND local_date <= ?3",
        params![business_id, from_date, to_date],
        |row| row.get(0),
    )?;

    let net_profit_centavos = gross_profit_centavos - expenses_centavos - damaged_lost_centavos;

    let stock_buys_centavos: i64 = conn.query_row(
        "SELECT COALESCE(SUM(total_centavos), 0)
         FROM stock_ins
         WHERE business_id = ?1 AND status = 'posted' AND is_opening = 0
           AND local_date >= ?2 AND local_date <= ?3",
        params![business_id, from_date, to_date],
        |row| row.get(0),
    )?;

    let (owner_withdrawals_centavos, owner_contributions_centavos): (i64, i64) = conn.query_row(
        "SELECT
            COALESCE(SUM(CASE WHEN direction = 'withdrawal' THEN amount_centavos ELSE 0 END), 0),
            COALESCE(SUM(CASE WHEN direction = 'contribution' THEN amount_centavos ELSE 0 END), 0)
         FROM owner_entries
         WHERE business_id = ?1 AND status = 'posted'
           AND local_date >= ?2 AND local_date <= ?3",
        params![business_id, from_date, to_date],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;

    let (transfers_total_centavos, transfer_fees_centavos): (i64, i64) = conn.query_row(
        "SELECT COALESCE(SUM(amount_centavos), 0), COALESCE(SUM(fee_centavos), 0)
         FROM transfers
         WHERE business_id = ?1 AND status = 'posted'
           AND local_date >= ?2 AND local_date <= ?3",
        params![business_id, from_date, to_date],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;

    // Daily sales (pre-aggregated sale_items COGS avoids O(N^2) correlated scan)
    let mut daily_stmt = conn.prepare(
        "SELECT s.local_date,
                COALESCE(SUM(s.total_centavos), 0),
                COALESCE(SUM(COALESCE(sic.cogs, 0)), 0),
                COUNT(*)
         FROM sales s
         LEFT JOIN (
             SELECT sale_id, SUM(cogs_centavos) AS cogs
             FROM sale_items
             WHERE business_id = ?1
             GROUP BY sale_id
         ) sic ON sic.sale_id = s.id
         WHERE s.business_id = ?1 AND s.status = 'posted'
           AND s.local_date >= ?2 AND s.local_date <= ?3
         GROUP BY s.local_date
         ORDER BY s.local_date DESC
         LIMIT 60",
    )?;
    let daily_sales = daily_stmt
        .query_map(params![business_id, from_date, to_date], |row| {
            let sales: i64 = row.get(1)?;
            let cogs: i64 = row.get(2)?;
            Ok(PeriodSalesRow {
                label: row.get(0)?,
                sales_centavos: sales,
                cogs_centavos: cogs,
                gross_profit_centavos: sales - cogs,
                count: row.get(3)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    // Monthly sales
    let mut monthly_stmt = conn.prepare(
        "SELECT substr(s.local_date, 1, 7) AS ym,
                COALESCE(SUM(s.total_centavos), 0),
                COALESCE(SUM(COALESCE(sic.cogs, 0)), 0),
                COUNT(*)
         FROM sales s
         LEFT JOIN (
             SELECT sale_id, SUM(cogs_centavos) AS cogs
             FROM sale_items
             WHERE business_id = ?1
             GROUP BY sale_id
         ) sic ON sic.sale_id = s.id
         WHERE s.business_id = ?1 AND s.status = 'posted'
           AND s.local_date >= ?2 AND s.local_date <= ?3
         GROUP BY ym
         ORDER BY ym DESC
         LIMIT 24",
    )?;
    let monthly_sales = monthly_stmt
        .query_map(params![business_id, from_date, to_date], |row| {
            let sales: i64 = row.get(1)?;
            let cogs: i64 = row.get(2)?;
            Ok(PeriodSalesRow {
                label: row.get(0)?,
                sales_centavos: sales,
                cogs_centavos: cogs,
                gross_profit_centavos: sales - cogs,
                count: row.get(3)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    // Best sellers (posted sales only)
    let mut bs_stmt = conn.prepare(
        "SELECT si.product_id, p.name, p.sell_mode,
                COALESCE(SUM(si.qty), 0),
                COALESCE(SUM(si.line_total_centavos - si.discount_share_centavos), 0),
                COALESCE(SUM((si.line_total_centavos - si.discount_share_centavos) - si.cogs_centavos), 0)
         FROM sale_items si
         JOIN sales s ON s.business_id = si.business_id AND s.id = si.sale_id
         JOIN products p ON p.business_id = si.business_id AND p.id = si.product_id
         WHERE s.business_id = ?1 AND s.status = 'posted'
           AND s.local_date >= ?2 AND s.local_date <= ?3
         GROUP BY si.product_id, p.name, p.sell_mode
         ORDER BY SUM(si.line_total_centavos - si.discount_share_centavos) DESC, COUNT(si.id) DESC
         LIMIT 20",
    )?;
    let best_sellers = bs_stmt
        .query_map(params![business_id, from_date, to_date], |row| {
            Ok(BestSellerRow {
                product_id: row.get(0)?,
                product_name: row.get(1)?,
                sell_mode: row.get(2)?,
                qty_sold: row.get(3)?,
                revenue_centavos: row.get(4)?,
                profit_centavos: row.get(5)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    // Sales by payment method: sum net money_entries for posted sales per account
    // so split payments and sukli from another account never double-count and always sum to sales_total.
    let mut pm_stmt = conn.prepare(
        "SELECT a.id, a.name,
                COALESCE(SUM(CASE WHEN m.entry_type = 'sale_payment' THEN m.amount_centavos ELSE 0 END), 0) AS pay_in,
                COALESCE(SUM(CASE WHEN m.entry_type = 'sale_change' THEN -m.amount_centavos ELSE 0 END), 0) AS chg_out,
                COALESCE(SUM(m.amount_centavos), 0) AS net_amt
         FROM money_entries m
         JOIN sales s ON m.ref_table = 'sales' AND s.business_id = m.business_id AND s.id = m.ref_id
         JOIN accounts a ON a.business_id = m.business_id AND a.id = m.account_id
         WHERE m.business_id = ?1
           AND s.status = 'posted'
           AND s.local_date >= ?2 AND s.local_date <= ?3
           AND m.entry_type IN ('sale_payment', 'sale_change')
         GROUP BY a.id, a.name
         ORDER BY net_amt DESC, a.sort_order ASC",
    )?;
    let sales_by_payment_method = pm_stmt
        .query_map(params![business_id, from_date, to_date], |row| {
            Ok(PaymentMethodRow {
                account_id: row.get(0)?,
                account_name: row.get(1)?,
                payment_in_centavos: row.get(2)?,
                change_out_centavos: row.get(3)?,
                net_centavos: row.get(4)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let received_centavos = received_between(conn, business_id, from_date, to_date)?;
    let (credit_sales_centavos, credit_unpaid_centavos): (i64, i64) = conn.query_row(
        &format!(
            "SELECT COALESCE(SUM(s.total_centavos), 0),
                    COALESCE(SUM(CASE WHEN {OWED_SQL} > 0 THEN {OWED_SQL} ELSE 0 END), 0)
             FROM sales s
             WHERE s.business_id = ?1 AND s.is_credit = 1 AND s.status = 'posted'
               AND s.local_date >= ?2 AND s.local_date <= ?3"
        ),
        params![business_id, from_date, to_date],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;

    Ok(ReportSummary {
        from_date: from_date.to_string(),
        to_date: to_date.to_string(),
        sales_total_centavos,
        sales_count,
        cogs_centavos,
        gross_profit_centavos,
        expenses_centavos,
        damaged_lost_centavos,
        net_profit_centavos,
        stock_buys_centavos,
        owner_withdrawals_centavos,
        owner_contributions_centavos,
        transfers_total_centavos,
        transfer_fees_centavos,
        received_centavos,
        credit_sales_centavos,
        credit_unpaid_centavos,
        daily_sales,
        monthly_sales,
        best_sellers,
        sales_by_payment_method,
    })
}
