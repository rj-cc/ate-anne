use crate::domain::costing::average_cost_per_unit_centavos;
use crate::domain::money::Centavos;
use crate::error::AppResult;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Product {
    pub id: i64,
    pub business_id: i64,
    pub name: String,
    pub sku: Option<String>,
    pub category_id: Option<i64>,
    pub category_name: Option<String>,
    pub unit: Option<String>,
    pub sell_mode: String,
    pub default_price_centavos: Centavos,
    pub low_stock_threshold: Option<i64>,
    pub stock_qty: i64,
    pub stock_value_centavos: Centavos,
    pub avg_cost_centavos: Centavos,
    pub opening_done: bool,
    pub notes: Option<String>,
    pub archived_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StockMovement {
    pub id: i64,
    pub business_id: i64,
    pub product_id: i64,
    pub movement_type: String,
    pub qty_delta: i64,
    pub value_delta_centavos: Centavos,
    pub qty_before: i64,
    pub qty_after: i64,
    pub value_after_centavos: Centavos,
    pub ref_table: Option<String>,
    pub ref_id: Option<i64>,
    pub reverses_movement_id: Option<i64>,
    pub note: Option<String>,
    pub occurred_at: String,
    pub local_date: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Category {
    pub id: i64,
    pub business_id: i64,
    pub name: String,
}

pub struct NewStockMovement<'a> {
    pub business_id: i64,
    pub product_id: i64,
    pub movement_type: &'a str,
    pub qty_delta: i64,
    pub value_delta_centavos: i64,
    pub qty_before: i64,
    pub qty_after: i64,
    pub value_after_centavos: i64,
    pub ref_table: Option<&'a str>,
    pub ref_id: Option<i64>,
    pub reverses_movement_id: Option<i64>,
    pub note: Option<&'a str>,
    pub occurred_at: &'a str,
    pub local_date: &'a str,
}

pub fn insert_stock_movement(conn: &Connection, m: &NewStockMovement<'_>) -> AppResult<i64> {
    conn.execute(
        "INSERT INTO stock_movements (
            business_id, product_id, movement_type, qty_delta, value_delta_centavos,
            qty_before, qty_after, value_after_centavos,
            ref_table, ref_id, reverses_movement_id, note, occurred_at, local_date
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
        params![
            m.business_id,
            m.product_id,
            m.movement_type,
            m.qty_delta,
            m.value_delta_centavos,
            m.qty_before,
            m.qty_after,
            m.value_after_centavos,
            m.ref_table,
            m.ref_id,
            m.reverses_movement_id,
            m.note,
            m.occurred_at,
            m.local_date,
        ],
    )?;
    Ok(conn.last_insert_rowid())
}

fn map_product_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<Product> {
    let sell_mode: String = row.get(7)?;
    let stock_qty: i64 = row.get(10)?;
    let stock_value_centavos: i64 = row.get(11)?;
    let opening_int: i64 = row.get(12)?;
    Ok(Product {
        id: row.get(0)?,
        business_id: row.get(1)?,
        name: row.get(2)?,
        sku: row.get(3)?,
        category_id: row.get(4)?,
        category_name: row.get(5)?,
        unit: row.get(6)?,
        avg_cost_centavos: average_cost_per_unit_centavos(
            stock_qty,
            stock_value_centavos,
            &sell_mode,
        )
        .unwrap_or(0),
        sell_mode,
        default_price_centavos: row.get(8)?,
        low_stock_threshold: row.get(9)?,
        stock_qty,
        stock_value_centavos,
        opening_done: opening_int != 0,
        notes: row.get(13)?,
        archived_at: row.get(14)?,
    })
}

pub fn find_product(
    conn: &Connection,
    business_id: i64,
    product_id: i64,
) -> AppResult<Option<Product>> {
    conn.query_row(
        "SELECT p.id, p.business_id, p.name, p.sku, p.category_id, c.name,
                p.unit, p.sell_mode, p.default_price_centavos, p.low_stock_threshold,
                p.stock_qty, p.stock_value_centavos, p.opening_done,
                p.notes, p.archived_at
         FROM products p
         LEFT JOIN categories c ON c.business_id = p.business_id AND c.id = p.category_id
         WHERE p.business_id = ?1 AND p.id = ?2",
        params![business_id, product_id],
        map_product_row,
    )
    .optional()
    .map_err(Into::into)
}

pub fn list_products(
    conn: &Connection,
    business_id: i64,
    search: Option<&str>,
    include_archived: bool,
    sort_by: &str,
) -> AppResult<Vec<Product>> {
    let order = match sort_by {
        "stock_asc" => "p.stock_qty ASC, lower(p.name) ASC",
        "stock_desc" => "p.stock_qty DESC, lower(p.name) ASC",
        "price_desc" => "p.default_price_centavos DESC, lower(p.name) ASC",
        "price_asc" => "p.default_price_centavos ASC, lower(p.name) ASC",
        "frequent" => "(SELECT COUNT(si.id) FROM sale_items si JOIN sales s ON s.business_id = si.business_id AND s.id = si.sale_id WHERE si.business_id = p.business_id AND si.product_id = p.id AND s.status = 'posted') DESC, lower(p.name) ASC",
        _ => "lower(p.name) ASC, p.id ASC",
    };

    let archive_clause = if include_archived {
        "AND p.deleted_at IS NULL"
    } else {
        "AND p.archived_at IS NULL AND p.deleted_at IS NULL"
    };

    let search_pattern = search
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| format!("%{}%", s.to_lowercase()));

    let sql = if search_pattern.is_some() {
        format!(
            "SELECT p.id, p.business_id, p.name, p.sku, p.category_id, c.name,
                    p.unit, p.sell_mode, p.default_price_centavos, p.low_stock_threshold,
                    p.stock_qty, p.stock_value_centavos, p.opening_done,
                    p.notes, p.archived_at
             FROM products p
             LEFT JOIN categories c ON c.business_id = p.business_id AND c.id = p.category_id
             WHERE p.business_id = ?1 {archive_clause}
               AND (lower(p.name) LIKE ?2 OR lower(COALESCE(p.sku, '')) LIKE ?2 OR lower(COALESCE(c.name, '')) LIKE ?2)
             ORDER BY CASE WHEN p.archived_at IS NULL THEN 0 ELSE 1 END, {order}"
        )
    } else {
        format!(
            "SELECT p.id, p.business_id, p.name, p.sku, p.category_id, c.name,
                    p.unit, p.sell_mode, p.default_price_centavos, p.low_stock_threshold,
                    p.stock_qty, p.stock_value_centavos, p.opening_done,
                    p.notes, p.archived_at
             FROM products p
             LEFT JOIN categories c ON c.business_id = p.business_id AND c.id = p.category_id
             WHERE p.business_id = ?1 {archive_clause}
             ORDER BY CASE WHEN p.archived_at IS NULL THEN 0 ELSE 1 END, {order}"
        )
    };

    let mut stmt = conn.prepare(&sql)?;
    let mut out = Vec::new();
    if let Some(pat) = search_pattern {
        let rows = stmt.query_map(params![business_id, pat], map_product_row)?;
        for r in rows {
            out.push(r?);
        }
    } else {
        let rows = stmt.query_map(params![business_id], map_product_row)?;
        for r in rows {
            out.push(r?);
        }
    }
    Ok(out)
}

pub fn find_or_create_category(
    conn: &Connection,
    business_id: i64,
    raw_name: &str,
) -> AppResult<Option<i64>> {
    let trimmed = raw_name.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    if let Some(existing) = conn
        .query_row(
            "SELECT id FROM categories WHERE business_id = ?1 AND lower(name) = lower(?2)",
            params![business_id, trimmed],
            |row| row.get::<_, i64>(0),
        )
        .optional()?
    {
        return Ok(Some(existing));
    }
    conn.execute(
        "INSERT INTO categories (business_id, name) VALUES (?1, ?2)",
        params![business_id, trimmed],
    )?;
    Ok(Some(conn.last_insert_rowid()))
}

pub fn list_categories(conn: &Connection, business_id: i64) -> AppResult<Vec<Category>> {
    let mut stmt = conn.prepare(
        "SELECT id, business_id, name FROM categories WHERE business_id = ?1 ORDER BY lower(name) ASC",
    )?;
    let rows = stmt.query_map(params![business_id], |row| {
        Ok(Category {
            id: row.get(0)?,
            business_id: row.get(1)?,
            name: row.get(2)?,
        })
    })?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r?);
    }
    Ok(out)
}

pub fn list_stock_movements(
    conn: &Connection,
    business_id: i64,
    product_id: i64,
    limit: i64,
) -> AppResult<Vec<StockMovement>> {
    let mut stmt = conn.prepare(
        "SELECT id, business_id, product_id, movement_type, qty_delta, value_delta_centavos,
                qty_before, qty_after, value_after_centavos,
                ref_table, ref_id, reverses_movement_id, note, occurred_at, local_date
         FROM stock_movements
         WHERE business_id = ?1 AND product_id = ?2
         ORDER BY occurred_at DESC, id DESC
         LIMIT ?3",
    )?;
    let rows = stmt.query_map(params![business_id, product_id, limit], |row| {
        Ok(StockMovement {
            id: row.get(0)?,
            business_id: row.get(1)?,
            product_id: row.get(2)?,
            movement_type: row.get(3)?,
            qty_delta: row.get(4)?,
            value_delta_centavos: row.get(5)?,
            qty_before: row.get(6)?,
            qty_after: row.get(7)?,
            value_after_centavos: row.get(8)?,
            ref_table: row.get(9)?,
            ref_id: row.get(10)?,
            reverses_movement_id: row.get(11)?,
            note: row.get(12)?,
            occurred_at: row.get(13)?,
            local_date: row.get(14)?,
        })
    })?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r?);
    }
    Ok(out)
}
