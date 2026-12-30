use crate::domain::costing::{average_unit_cost_centavos, remove_weighted_average_cost};
use crate::domain::money::Centavos;
use crate::error::{AppError, AppResult};
use crate::storage::business::{find_business, get_business_settings};
use crate::storage::inventory::{
    find_or_create_category, find_product, insert_stock_movement, list_categories, list_products,
    list_stock_movements, Category, NewStockMovement, Product, StockMovement,
};
use crate::storage::money::{apply_money_entry, ensure_sufficient_funds, NewMoneyEntry};
use chrono::{Local, Utc};
use rusqlite::{params, Connection, TransactionBehavior};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InventoryOverview {
    pub products: Vec<Product>,
    pub categories: Vec<Category>,
    pub total_inventory_value_centavos: Centavos,
    pub total_units: i64,
    pub low_stock_count: i64,
    pub out_of_stock_count: i64,
    pub default_low_stock: i64,
    pub default_low_stock_kilo: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProductDetail {
    pub product: Product,
    pub movements: Vec<StockMovement>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateProductInput {
    pub business_id: i64,
    pub name: String,
    pub default_price_centavos: Centavos,
    pub sku: Option<String>,
    pub category_name: Option<String>,
    pub unit: Option<String>,
    #[serde(default)]
    pub sell_mode: Option<String>,
    pub low_stock_threshold: Option<i64>,
    pub notes: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProductInput {
    pub business_id: i64,
    pub product_id: i64,
    pub name: String,
    pub default_price_centavos: Centavos,
    pub sku: Option<String>,
    pub category_name: Option<String>,
    pub unit: Option<String>,
    #[serde(default)]
    pub sell_mode: Option<String>,
    pub low_stock_threshold: Option<i64>,
    pub notes: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpeningStockInput {
    pub business_id: i64,
    pub product_id: i64,
    pub qty: i64,
    pub total_cost_centavos: Centavos,
    pub note: Option<String>,
    pub local_date: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdjustStockInput {
    pub business_id: i64,
    pub product_id: i64,
    pub counted_qty: i64,
    pub added_unit_cost_centavos: Option<Centavos>,
    pub reason: String,
    pub local_date: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DamagedLostInput {
    pub business_id: i64,
    pub product_id: i64,
    #[serde(default)]
    pub qty: i64,
    #[serde(default)]
    pub actual_qty: Option<i64>,
    pub reason: String,
    pub local_date: Option<String>,
}

fn clean_opt(s: Option<String>) -> Option<String> {
    s.map(|v| v.trim().to_string()).filter(|v| !v.is_empty())
}

fn resolve_local_date(input: Option<String>) -> String {
    clean_opt(input).unwrap_or_else(|| Local::now().format("%Y-%m-%d").to_string())
}

fn ensure_active_business(conn: &Connection, business_id: i64) -> AppResult<()> {
    let biz = find_business(conn, business_id)?
        .ok_or_else(|| AppError::NotFound(format!("Business {business_id} was not found.")))?;
    if biz.status != "active" {
        return Err(AppError::Conflict(
            "Cannot modify an archived business.".into(),
        ));
    }
    Ok(())
}

pub fn get_inventory_overview(
    conn: &Connection,
    business_id: i64,
    search: Option<&str>,
    sort_by: Option<&str>,
    include_archived: bool,
) -> AppResult<InventoryOverview> {
    let settings = get_business_settings(conn, business_id)?;
    let products = list_products(
        conn,
        business_id,
        search,
        include_archived,
        sort_by.unwrap_or("name"),
    )?;
    let categories = list_categories(conn, business_id)?;

    let all_active = list_products(conn, business_id, None, false, "name")?;
    let mut total_value: i64 = 0;
    let mut total_units: i64 = 0;
    let mut low_count: i64 = 0;
    let mut out_count: i64 = 0;

    for p in &all_active {
        total_value += p.stock_value_centavos;
        total_units += p.stock_qty;
        if p.opening_done {
            if p.stock_qty == 0 {
                out_count += 1;
            } else {
                let fallback = if p.sell_mode == "kilo" {
                    settings.low_stock_kilo_default
                } else {
                    settings.low_stock_default
                };
                let threshold = p.low_stock_threshold.unwrap_or(fallback);
                if threshold > 0 && p.stock_qty <= threshold {
                    low_count += 1;
                }
            }
        }
    }

    Ok(InventoryOverview {
        products,
        categories,
        total_inventory_value_centavos: total_value,
        total_units,
        low_stock_count: low_count,
        out_of_stock_count: out_count,
        default_low_stock: settings.low_stock_default,
        default_low_stock_kilo: settings.low_stock_kilo_default,
    })
}

pub fn get_product_detail(
    conn: &Connection,
    business_id: i64,
    product_id: i64,
) -> AppResult<ProductDetail> {
    let product = find_product(conn, business_id, product_id)?
        .ok_or_else(|| AppError::NotFound("Product not found.".into()))?;
    let movements = list_stock_movements(conn, business_id, product_id, 100)?;
    Ok(ProductDetail { product, movements })
}

pub fn create_product(conn: &mut Connection, input: CreateProductInput) -> AppResult<Product> {
    let name = input.name.trim().to_string();
    if name.is_empty() {
        return Err(AppError::Validation("Product name cannot be empty.".into()));
    }
    if input.default_price_centavos < 0 {
        return Err(AppError::Validation(
            "Selling price cannot be negative.".into(),
        ));
    }
    if let Some(t) = input.low_stock_threshold {
        if t < 0 {
            return Err(AppError::Validation(
                "Low-stock threshold cannot be negative.".into(),
            ));
        }
    }

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    ensure_active_business(&tx, input.business_id)?;

    let category_id = match input.category_name {
        Some(ref c) => find_or_create_category(&tx, input.business_id, c)?,
        None => None,
    };

    let sell_mode = normalize_sell_mode(input.sell_mode.as_deref())?;
    let unit_val = match clean_opt(input.unit) {
        Some(u) => Some(u),
        None if sell_mode == "kilo" => Some("kg".to_string()),
        None => None,
    };
    tx.execute(
        "INSERT INTO products (
            business_id, name, sku, category_id, unit, sell_mode,
            default_price_centavos, low_stock_threshold, notes
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            input.business_id,
            name,
            clean_opt(input.sku),
            category_id,
            unit_val,
            sell_mode,
            input.default_price_centavos,
            input.low_stock_threshold,
            clean_opt(input.notes),
        ],
    )?;
    let product_id = tx.last_insert_rowid();
    tx.commit()?;

    find_product(conn, input.business_id, product_id)?
        .ok_or_else(|| AppError::Internal("Created product could not be reloaded.".into()))
}

pub fn update_product(conn: &mut Connection, input: UpdateProductInput) -> AppResult<Product> {
    let name = input.name.trim().to_string();
    if name.is_empty() {
        return Err(AppError::Validation("Product name cannot be empty.".into()));
    }
    if input.default_price_centavos < 0 {
        return Err(AppError::Validation(
            "Selling price cannot be negative.".into(),
        ));
    }
    if let Some(t) = input.low_stock_threshold {
        if t < 0 {
            return Err(AppError::Validation(
                "Low-stock threshold cannot be negative.".into(),
            ));
        }
    }

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    ensure_active_business(&tx, input.business_id)?;
    let existing = find_product(&tx, input.business_id, input.product_id)?
        .ok_or_else(|| AppError::NotFound("Product not found.".into()))?;
    if existing.archived_at.is_some() {
        return Err(AppError::Conflict(
            "Restore this product before editing it.".into(),
        ));
    }

    let category_id = match input.category_name {
        Some(ref c) => find_or_create_category(&tx, input.business_id, c)?,
        None => None,
    };

    let next_sell_mode = match input.sell_mode.as_deref() {
        Some(raw) => normalize_sell_mode(Some(raw))?,
        None => existing.sell_mode.as_str(),
    };
    if next_sell_mode != existing.sell_mode {
        let mov_count: i64 = tx.query_row(
            "SELECT COUNT(*) FROM stock_movements WHERE business_id = ?1 AND product_id = ?2",
            params![input.business_id, input.product_id],
            |r| r.get(0),
        )?;
        let sale_count: i64 = tx.query_row(
            "SELECT COUNT(*) FROM sale_items WHERE business_id = ?1 AND product_id = ?2",
            params![input.business_id, input.product_id],
            |r| r.get(0),
        )?;
        if mov_count > 0 || sale_count > 0 || existing.stock_qty > 0 {
            return Err(AppError::Validation(
                "Cannot change between piece and kilo once a product has stock or sales history. Create a new product instead.".into(),
            ));
        }
    }
    let unit_val = match clean_opt(input.unit) {
        Some(u) => Some(u),
        None if next_sell_mode == "kilo" => Some("kg".to_string()),
        None => None,
    };
    tx.execute(
        "UPDATE products
         SET name = ?1, sku = ?2, category_id = ?3, unit = ?4, sell_mode = ?5,
             default_price_centavos = ?6, low_stock_threshold = ?7, notes = ?8
         WHERE business_id = ?9 AND id = ?10",
        params![
            name,
            clean_opt(input.sku),
            category_id,
            unit_val,
            next_sell_mode,
            input.default_price_centavos,
            input.low_stock_threshold,
            clean_opt(input.notes),
            input.business_id,
            input.product_id,
        ],
    )?;
    tx.commit()?;

    find_product(conn, input.business_id, input.product_id)?
        .ok_or_else(|| AppError::NotFound("Product not found.".into()))
}

pub fn archive_product(
    conn: &mut Connection,
    business_id: i64,
    product_id: i64,
) -> AppResult<Product> {
    let now = Utc::now().to_rfc3339();
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    ensure_active_business(&tx, business_id)?;
    let existing = find_product(&tx, business_id, product_id)?
        .ok_or_else(|| AppError::NotFound("Product not found.".into()))?;
    if existing.archived_at.is_some() {
        return Err(AppError::Conflict("Product is already archived.".into()));
    }
    tx.execute(
        "UPDATE products SET archived_at = ?1 WHERE business_id = ?2 AND id = ?3",
        params![now, business_id, product_id],
    )?;
    tx.commit()?;
    find_product(conn, business_id, product_id)?
        .ok_or_else(|| AppError::NotFound("Product not found.".into()))
}

pub fn restore_product(
    conn: &mut Connection,
    business_id: i64,
    product_id: i64,
) -> AppResult<Product> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    ensure_active_business(&tx, business_id)?;
    let existing = find_product(&tx, business_id, product_id)?
        .ok_or_else(|| AppError::NotFound("Product not found.".into()))?;
    if existing.archived_at.is_none() {
        return Err(AppError::Conflict("Product is already active.".into()));
    }
    let deleted: i64 = tx.query_row(
        "SELECT COUNT(*) FROM products WHERE business_id = ?1 AND id = ?2 AND deleted_at IS NOT NULL",
        params![business_id, product_id],
        |row| row.get(0),
    )?;
    if deleted == 1 {
        return Err(AppError::NotFound("Product not found.".into()));
    }
    tx.execute(
        "UPDATE products SET archived_at = NULL WHERE business_id = ?1 AND id = ?2",
        params![business_id, product_id],
    )?;
    tx.commit()?;
    find_product(conn, business_id, product_id)?
        .ok_or_else(|| AppError::NotFound("Product not found.".into()))
}

pub fn set_opening_stock(
    conn: &mut Connection,
    input: OpeningStockInput,
) -> AppResult<ProductDetail> {
    if input.qty < 0 {
        return Err(AppError::Validation(
            "Starting stock quantity cannot be negative.".into(),
        ));
    }
    if input.total_cost_centavos < 0 {
        return Err(AppError::Validation(
            "Starting stock cost cannot be negative.".into(),
        ));
    }
    if input.qty == 0 && input.total_cost_centavos > 0 {
        return Err(AppError::Validation(
            "Starting stock cost must be 0 when starting quantity is 0.".into(),
        ));
    }

    let now = Utc::now().to_rfc3339();
    let local_date = resolve_local_date(input.local_date);
    let note = clean_opt(input.note).unwrap_or_else(|| "Starting stock".into());

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    ensure_active_business(&tx, input.business_id)?;
    let product = find_product(&tx, input.business_id, input.product_id)?
        .ok_or_else(|| AppError::NotFound("Product not found.".into()))?;
    if product.opening_done {
        return Err(AppError::Conflict(
            "Starting stock was already recorded for this product. Use Adjust stock instead."
                .into(),
        ));
    }
    if product.stock_qty != 0 || product.stock_value_centavos != 0 {
        return Err(AppError::Conflict(
            "Product already has stock movements. Use Adjust stock instead.".into(),
        ));
    }

    tx.execute(
        "UPDATE products
         SET stock_qty = ?1, stock_value_centavos = ?2, opening_done = 1
         WHERE business_id = ?3 AND id = ?4",
        params![
            input.qty,
            input.total_cost_centavos,
            input.business_id,
            input.product_id,
        ],
    )?;

    insert_stock_movement(
        &tx,
        &NewStockMovement {
            business_id: input.business_id,
            product_id: input.product_id,
            movement_type: "opening",
            qty_delta: input.qty,
            value_delta_centavos: input.total_cost_centavos,
            qty_before: 0,
            qty_after: input.qty,
            value_after_centavos: input.total_cost_centavos,
            ref_table: None,
            ref_id: None,
            reverses_movement_id: None,
            note: Some(&note),
            occurred_at: &now,
            local_date: &local_date,
        },
    )?;

    tx.commit()?;
    get_product_detail(conn, input.business_id, input.product_id)
}

pub fn adjust_stock(conn: &mut Connection, input: AdjustStockInput) -> AppResult<ProductDetail> {
    if input.counted_qty < 0 {
        return Err(AppError::Validation(
            "Counted stock cannot be negative.".into(),
        ));
    }
    let reason = input.reason.trim().to_string();
    if reason.is_empty() {
        return Err(AppError::Validation(
            "Please enter a reason for the stock adjustment.".into(),
        ));
    }
    if let Some(c) = input.added_unit_cost_centavos {
        if c < 0 {
            return Err(AppError::Validation("Unit cost cannot be negative.".into()));
        }
    }

    let now = Utc::now().to_rfc3339();
    let local_date = resolve_local_date(input.local_date);

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    ensure_active_business(&tx, input.business_id)?;
    let product = find_product(&tx, input.business_id, input.product_id)?
        .ok_or_else(|| AppError::NotFound("Product not found.".into()))?;

    let diff = input.counted_qty - product.stock_qty;
    if diff == 0 {
        return Err(AppError::Validation(
            "Counted quantity matches the current stock. No adjustment needed.".into(),
        ));
    }

    let (movement_type, value_delta, new_value) = if diff > 0 {
        let unit_cost = input.added_unit_cost_centavos.unwrap_or_else(|| {
            average_unit_cost_centavos(product.stock_qty, product.stock_value_centavos)
        });
        let added_val = unit_cost
            .checked_mul(diff)
            .ok_or_else(|| AppError::Validation("Stock adjustment value is too large.".into()))?;
        (
            "adjustment_in",
            added_val,
            product.stock_value_centavos + added_val,
        )
    } else {
        let remove_qty = -diff;
        let removed_val = remove_weighted_average_cost(
            product.stock_qty,
            product.stock_value_centavos,
            remove_qty,
        )?;
        (
            "adjustment_out",
            -removed_val,
            product.stock_value_centavos - removed_val,
        )
    };

    tx.execute(
        "INSERT INTO adjustments (
            business_id, kind, product_id, counted_qty, reason, occurred_at, local_date
         ) VALUES (?1, 'stock', ?2, ?3, ?4, ?5, ?6)",
        params![
            input.business_id,
            input.product_id,
            input.counted_qty,
            reason,
            now,
            local_date,
        ],
    )?;
    let adj_id = tx.last_insert_rowid();

    tx.execute(
        "UPDATE products
         SET stock_qty = ?1, stock_value_centavos = ?2, opening_done = 1
         WHERE business_id = ?3 AND id = ?4",
        params![
            input.counted_qty,
            new_value,
            input.business_id,
            input.product_id,
        ],
    )?;

    insert_stock_movement(
        &tx,
        &NewStockMovement {
            business_id: input.business_id,
            product_id: input.product_id,
            movement_type,
            qty_delta: diff,
            value_delta_centavos: value_delta,
            qty_before: product.stock_qty,
            qty_after: input.counted_qty,
            value_after_centavos: new_value,
            ref_table: Some("adjustments"),
            ref_id: Some(adj_id),
            reverses_movement_id: None,
            note: Some(&reason),
            occurred_at: &now,
            local_date: &local_date,
        },
    )?;

    tx.commit()?;
    get_product_detail(conn, input.business_id, input.product_id)
}

pub fn record_damaged_lost(
    conn: &mut Connection,
    input: DamagedLostInput,
) -> AppResult<ProductDetail> {
    let reason = input.reason.trim().to_string();
    if reason.is_empty() {
        return Err(AppError::Validation(
            "Please enter a reason (e.g. spoiled, trimmed/bones, weight loss).".into(),
        ));
    }

    let now = Utc::now().to_rfc3339();
    let local_date = resolve_local_date(input.local_date);

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    ensure_active_business(&tx, input.business_id)?;
    let product = find_product(&tx, input.business_id, input.product_id)?
        .ok_or_else(|| AppError::NotFound("Product not found.".into()))?;

    let qty_lost = match input.actual_qty {
        Some(actual) => {
            if actual < 0 {
                return Err(AppError::Validation(
                    "Actual stock on hand cannot be negative.".into(),
                ));
            }
            if actual >= product.stock_qty {
                return Err(AppError::Validation(
                    "Actual weighed/counted stock must be less than current stock to record a loss.".into(),
                ));
            }
            product.stock_qty - actual
        }
        None => {
            if input.qty <= 0 {
                return Err(AppError::Validation(
                    "Lost quantity must be greater than zero.".into(),
                ));
            }
            input.qty
        }
    };

    let removed_val =
        remove_weighted_average_cost(product.stock_qty, product.stock_value_centavos, qty_lost)?;
    let new_qty = product.stock_qty - qty_lost;
    let new_value = product.stock_value_centavos - removed_val;

    tx.execute(
        "INSERT INTO adjustments (
            business_id, kind, product_id, counted_qty, reason, occurred_at, local_date
         ) VALUES (?1, 'stock', ?2, ?3, ?4, ?5, ?6)",
        params![
            input.business_id,
            input.product_id,
            new_qty,
            format!("Damaged/lost: {reason}"),
            now,
            local_date,
        ],
    )?;
    let adj_id = tx.last_insert_rowid();

    tx.execute(
        "UPDATE products
         SET stock_qty = ?1, stock_value_centavos = ?2
         WHERE business_id = ?3 AND id = ?4",
        params![new_qty, new_value, input.business_id, input.product_id],
    )?;

    insert_stock_movement(
        &tx,
        &NewStockMovement {
            business_id: input.business_id,
            product_id: input.product_id,
            movement_type: "damaged_lost",
            qty_delta: -qty_lost,
            value_delta_centavos: -removed_val,
            qty_before: product.stock_qty,
            qty_after: new_qty,
            value_after_centavos: new_value,
            ref_table: Some("adjustments"),
            ref_id: Some(adj_id),
            reverses_movement_id: None,
            note: Some(&reason),
            occurred_at: &now,
            local_date: &local_date,
        },
    )?;

    tx.commit()?;
    get_product_detail(conn, input.business_id, input.product_id)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeleteProductResult {
    pub product_id: i64,
    /// "removed" when the product had no history and was deleted outright,
    /// "hidden" when it had history and was hidden while past records keep it.
    pub outcome: String,
    pub remaining_stock: i64,
}

/// Deletes a product. With no history it is removed outright; with history it is
/// hidden from lists and pickers while past sales, stock buys and reports keep it.
pub fn delete_product(
    conn: &mut Connection,
    business_id: i64,
    product_id: i64,
) -> AppResult<DeleteProductResult> {
    let now = Utc::now().to_rfc3339();
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    ensure_active_business(&tx, business_id)?;
    let existing = find_product(&tx, business_id, product_id)?
        .ok_or_else(|| AppError::NotFound("Product not found.".into()))?;
    let deleted: i64 = tx.query_row(
        "SELECT COUNT(*) FROM products WHERE business_id = ?1 AND id = ?2 AND deleted_at IS NOT NULL",
        params![business_id, product_id],
        |row| row.get(0),
    )?;
    if deleted == 1 {
        return Err(AppError::NotFound("Product not found.".into()));
    }
    let history: i64 = tx.query_row(
        "SELECT (SELECT COUNT(*) FROM sale_items WHERE business_id = ?1 AND product_id = ?2)
              + (SELECT COUNT(*) FROM stock_in_lines WHERE business_id = ?1 AND product_id = ?2)
              + (SELECT COUNT(*) FROM stock_movements WHERE business_id = ?1 AND product_id = ?2)
              + (SELECT COUNT(*) FROM adjustments WHERE business_id = ?1 AND product_id = ?2)",
        params![business_id, product_id],
        |row| row.get(0),
    )?;
    let outcome = if history == 0 {
        tx.execute(
            "DELETE FROM products WHERE business_id = ?1 AND id = ?2",
            params![business_id, product_id],
        )?;
        "removed"
    } else {
        tx.execute(
            "UPDATE products SET deleted_at = ?1, archived_at = COALESCE(archived_at, ?1)
             WHERE business_id = ?2 AND id = ?3",
            params![now, business_id, product_id],
        )?;
        "hidden"
    };
    tx.commit()?;
    Ok(DeleteProductResult {
        product_id,
        outcome: outcome.into(),
        remaining_stock: existing.stock_qty,
    })
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchProductItemInput {
    pub name: String,
    pub default_price_centavos: Centavos,
    pub sku: Option<String>,
    pub category_name: Option<String>,
    pub unit: Option<String>,
    #[serde(default)]
    pub sell_mode: Option<String>,
    pub low_stock_threshold: Option<i64>,
    pub notes: Option<String>,
    pub qty: Option<i64>,
    pub total_cost_centavos: Option<Centavos>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateProductsBatchInput {
    pub business_id: i64,
    pub items: Vec<BatchProductItemInput>,
    /// "opening" (already owned, no money deducted) or "purchase" (paid from account_id).
    pub stock_mode: Option<String>,
    pub account_id: Option<i64>,
    pub supplier_note: Option<String>,
    pub local_date: Option<String>,
}

/// Create one or more products with optional starting or purchased stock in a single transaction.
pub fn create_products_batch(
    conn: &mut Connection,
    input: CreateProductsBatchInput,
) -> AppResult<Vec<Product>> {
    if input.items.is_empty() {
        return Err(AppError::Validation("Add at least one product.".into()));
    }
    let stock_mode = input.stock_mode.as_deref().unwrap_or("opening");
    if !matches!(stock_mode, "opening" | "purchase") {
        return Err(AppError::Validation(
            "Stock mode must be opening or purchase.".into(),
        ));
    }
    let mut purchase_total: i64 = 0;
    let mut has_stock_lines = false;
    for item in &input.items {
        if item.name.trim().is_empty() {
            return Err(AppError::Validation("Product name cannot be empty.".into()));
        }
        if item.default_price_centavos < 0 {
            return Err(AppError::Validation(
                "Selling price cannot be negative.".into(),
            ));
        }
        if let Some(t) = item.low_stock_threshold {
            if t < 0 {
                return Err(AppError::Validation(
                    "Low-stock threshold cannot be negative.".into(),
                ));
            }
        }
        let qty = item.qty.unwrap_or(0);
        let cost = item.total_cost_centavos.unwrap_or(0);
        if qty < 0 {
            return Err(AppError::Validation(
                "Stock quantity cannot be negative.".into(),
            ));
        }
        if cost < 0 {
            return Err(AppError::Validation(
                "Stock cost cannot be negative.".into(),
            ));
        }
        if qty == 0 && cost > 0 {
            return Err(AppError::Validation(
                "Stock cost must be 0 when quantity is 0.".into(),
            ));
        }
        if qty > 0 {
            has_stock_lines = true;
            purchase_total = purchase_total
                .checked_add(cost)
                .ok_or_else(|| AppError::Validation("Total stock cost is too large.".into()))?;
        }
    }

    let now = Utc::now().to_rfc3339();
    let local_date = resolve_local_date(input.local_date);
    let supplier_note = clean_opt(input.supplier_note);

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    ensure_active_business(&tx, input.business_id)?;

    let pay_account_id = if has_stock_lines && stock_mode == "purchase" {
        let aid = input.account_id.ok_or_else(|| {
            AppError::Validation("Choose which account paid for this stock.".into())
        })?;
        let ok: i64 = tx.query_row(
            "SELECT COUNT(*) FROM accounts WHERE business_id = ?1 AND id = ?2 AND archived_at IS NULL",
            params![input.business_id, aid],
            |r| r.get(0),
        )?;
        if ok != 1 {
            return Err(AppError::Validation(
                "That account is not available. Choose another account.".into(),
            ));
        }
        if purchase_total > 0 {
            ensure_sufficient_funds(&tx, input.business_id, aid, purchase_total)?;
        }
        Some(aid)
    } else {
        None
    };

    let mut created_ids = Vec::with_capacity(input.items.len());
    let mut stock_lines: Vec<(i64, i64, i64)> = Vec::new();

    for item in &input.items {
        let category_id = match item.category_name {
            Some(ref c) => find_or_create_category(&tx, input.business_id, c)?,
            None => None,
        };
        let qty = item.qty.unwrap_or(0);
        let cost = item.total_cost_centavos.unwrap_or(0);
        tx.execute(
            "INSERT INTO products (
                business_id, name, sku, category_id, unit, sell_mode,
                default_price_centavos, low_stock_threshold, notes,
                stock_qty, stock_value_centavos, opening_done
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
            params![
                input.business_id,
                item.name.trim(),
                clean_opt(item.sku.clone()),
                category_id,
                clean_opt(item.unit.clone()).or_else(|| {
                    if item.sell_mode.as_deref() == Some("kilo") {
                        Some("kg".to_string())
                    } else {
                        None
                    }
                }),
                normalize_sell_mode(item.sell_mode.as_deref())?,
                item.default_price_centavos,
                item.low_stock_threshold,
                clean_opt(item.notes.clone()),
                qty,
                cost,
                if qty > 0 { 1 } else { 0 },
            ],
        )?;
        let pid = tx.last_insert_rowid();
        created_ids.push(pid);
        if qty > 0 {
            stock_lines.push((pid, qty, cost));
        }
    }

    if !stock_lines.is_empty() {
        if stock_mode == "opening" {
            for (pid, qty, cost) in &stock_lines {
                insert_stock_movement(
                    &tx,
                    &NewStockMovement {
                        business_id: input.business_id,
                        product_id: *pid,
                        movement_type: "opening",
                        qty_delta: *qty,
                        value_delta_centavos: *cost,
                        qty_before: 0,
                        qty_after: *qty,
                        value_after_centavos: *cost,
                        ref_table: None,
                        ref_id: None,
                        reverses_movement_id: None,
                        note: Some("Starting stock"),
                        occurred_at: &now,
                        local_date: &local_date,
                    },
                )?;
            }
        } else if let Some(aid) = pay_account_id {
            tx.execute(
                "INSERT INTO stock_ins (
                    business_id, account_id, shipping_centavos, lines_total_centavos, total_centavos,
                    supplier_note, occurred_at, local_date, status, is_opening
                 ) VALUES (?1, ?2, 0, ?3, ?3, ?4, ?5, ?6, 'posted', 0)",
                params![
                    input.business_id,
                    aid,
                    purchase_total,
                    supplier_note,
                    now,
                    local_date,
                ],
            )?;
            let stock_in_id = tx.last_insert_rowid();
            let mv_note = supplier_note.as_deref().unwrap_or("Stock buy");
            for (pid, qty, cost) in &stock_lines {
                tx.execute(
                    "INSERT INTO stock_in_lines (
                        business_id, stock_in_id, product_id, qty,
                        line_amount_centavos, shipping_share_centavos, landed_cost_centavos
                     ) VALUES (?1, ?2, ?3, ?4, ?5, 0, ?5)",
                    params![input.business_id, stock_in_id, *pid, *qty, *cost],
                )?;
                insert_stock_movement(
                    &tx,
                    &NewStockMovement {
                        business_id: input.business_id,
                        product_id: *pid,
                        movement_type: "stock_in",
                        qty_delta: *qty,
                        value_delta_centavos: *cost,
                        qty_before: 0,
                        qty_after: *qty,
                        value_after_centavos: *cost,
                        ref_table: Some("stock_ins"),
                        ref_id: Some(stock_in_id),
                        reverses_movement_id: None,
                        note: Some(mv_note),
                        occurred_at: &now,
                        local_date: &local_date,
                    },
                )?;
            }
            if purchase_total > 0 {
                apply_money_entry(
                    &tx,
                    &NewMoneyEntry {
                        business_id: input.business_id,
                        account_id: aid,
                        amount_centavos: -purchase_total,
                        entry_type: "stock_in",
                        ref_table: Some("stock_ins"),
                        ref_id: Some(stock_in_id),
                        reverses_entry_id: None,
                        occurred_at: &now,
                        local_date: &local_date,
                    },
                )?;
            }
        }
    }

    tx.commit()?;
    let mut out = Vec::with_capacity(created_ids.len());
    for id in created_ids {
        if let Some(p) = find_product(conn, input.business_id, id)? {
            out.push(p);
        }
    }
    Ok(out)
}

/// Quick selling-price change from Inventory or New Sale.
/// Affects only future sales; never changes stock quantity, average cost, or past receipts.
pub fn update_product_price(
    conn: &Connection,
    business_id: i64,
    product_id: i64,
    default_price_centavos: Centavos,
) -> AppResult<Product> {
    if default_price_centavos < 0 {
        return Err(AppError::Validation(
            "Selling price cannot be negative.".into(),
        ));
    }
    let _existing = find_product(conn, business_id, product_id)?
        .ok_or_else(|| AppError::NotFound("Product not found.".into()))?;
    conn.execute(
        "UPDATE products SET default_price_centavos = ?1 WHERE business_id = ?2 AND id = ?3",
        params![default_price_centavos, business_id, product_id],
    )?;
    find_product(conn, business_id, product_id)?
        .ok_or_else(|| AppError::NotFound("Product not found after price update.".into()))
}

pub fn normalize_sell_mode(raw: Option<&str>) -> AppResult<&'static str> {
    match raw.map(|s| s.trim().to_lowercase()).as_deref() {
        None | Some("") | Some("piece") => Ok("piece"),
        Some("kilo") => Ok("kilo"),
        Some(other) => Err(AppError::Validation(format!(
            "Invalid product unit mode '{other}'. Use 'piece' or 'kilo'."
        ))),
    }
}
