use crate::backup;
use crate::domain::money::Centavos;
use crate::error::{AppError, AppResult};
use crate::storage::business::find_business;
use crate::storage::connection::Database;
use crate::storage::inventory::{
    find_or_create_category, find_product, insert_stock_movement, list_products, NewStockMovement,
    Product,
};
use chrono::{Local, Utc};
use rusqlite::{params, Connection, OpenFlags, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::path::Path;

pub const PRODUCT_LIST_FORMAT: &str = "ate-anne-products";
pub const PRODUCT_LIST_VERSION: u32 = 1;

fn default_sell_mode() -> String {
    "piece".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportedProductItem {
    pub name: String,
    pub default_price_centavos: Centavos,
    pub sku: Option<String>,
    pub category_name: Option<String>,
    pub unit: Option<String>,
    #[serde(default = "default_sell_mode")]
    pub sell_mode: String,
    pub low_stock_threshold: Option<i64>,
    pub notes: Option<String>,
    pub stock_qty: i64,
    pub stock_value_centavos: Centavos,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProductListFile {
    pub format: String,
    pub version: u32,
    pub exported_at: String,
    pub business_name: String,
    pub products: Vec<ExportedProductItem>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportProductListResult {
    pub file_name: String,
    pub file_path: String,
    pub count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportCandidate {
    pub name: String,
    pub default_price_centavos: Centavos,
    pub sku: Option<String>,
    pub category_name: Option<String>,
    pub unit: Option<String>,
    #[serde(default = "default_sell_mode")]
    pub sell_mode: String,
    pub low_stock_threshold: Option<i64>,
    pub notes: Option<String>,
    pub stock_qty: i64,
    pub stock_value_centavos: Centavos,
    pub is_duplicate: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportSourceBusiness {
    pub business_id: i64,
    pub business_name: String,
    pub products: Vec<ImportCandidate>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProductImportPreview {
    pub source_label: String,
    pub businesses: Vec<ImportSourceBusiness>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportProductsInput {
    pub business_id: i64,
    pub items: Vec<ExportedProductItem>,
    pub include_stock: bool,
    pub skip_duplicates: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportProductsResult {
    pub imported_count: usize,
    pub skipped_count: usize,
    pub products: Vec<Product>,
}

fn norm_key(s: &str) -> String {
    s.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
}

fn existing_keys(
    conn: &Connection,
    business_id: i64,
) -> AppResult<(HashSet<String>, HashSet<String>)> {
    let mut skus = HashSet::new();
    let mut names = HashSet::new();
    let mut stmt = conn
        .prepare("SELECT name, sku FROM products WHERE business_id = ?1 AND deleted_at IS NULL")?;
    let rows = stmt.query_map(params![business_id], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?))
    })?;
    for r in rows {
        let (name, sku) = r?;
        names.insert(norm_key(&name));
        if let Some(s) = sku {
            let k = norm_key(&s);
            if !k.is_empty() {
                skus.insert(k);
            }
        }
    }
    Ok((skus, names))
}

fn is_dup(
    name: &str,
    sku: &Option<String>,
    skus: &HashSet<String>,
    names: &HashSet<String>,
) -> bool {
    if let Some(s) = sku {
        let k = norm_key(s);
        if !k.is_empty() && skus.contains(&k) {
            return true;
        }
    }
    names.contains(&norm_key(name))
}

pub fn export_product_list(
    conn: &Connection,
    data_dir: &Path,
    business_id: i64,
) -> AppResult<ExportProductListResult> {
    let biz = find_business(conn, business_id)?
        .ok_or_else(|| AppError::NotFound("Business not found.".into()))?;
    let products = list_products(conn, business_id, None, false, "name")?;
    let items: Vec<ExportedProductItem> = products
        .into_iter()
        .map(|p| ExportedProductItem {
            name: p.name,
            default_price_centavos: p.default_price_centavos,
            sku: p.sku,
            category_name: p.category_name,
            unit: p.unit,
            sell_mode: p.sell_mode,
            low_stock_threshold: p.low_stock_threshold,
            notes: p.notes,
            stock_qty: p.stock_qty,
            stock_value_centavos: p.stock_value_centavos,
        })
        .collect();
    let count = items.len();
    let file_obj = ProductListFile {
        format: PRODUCT_LIST_FORMAT.to_string(),
        version: PRODUCT_LIST_VERSION,
        exported_at: Utc::now().to_rfc3339(),
        business_name: biz.name.clone(),
        products: items,
    };
    let exports_dir = data_dir.join("exports");
    fs::create_dir_all(&exports_dir)?;
    let slug: String = biz
        .name
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() {
                c.to_ascii_lowercase()
            } else {
                '-'
            }
        })
        .collect::<String>()
        .trim_matches('-')
        .to_string();
    let ts = Local::now().format("%Y%m%d-%H%M%S");
    let file_name = format!(
        "{}-products-{ts}.ateanne-products.json",
        if slug.is_empty() { "ate-anne" } else { &slug }
    );
    let file_path = exports_dir.join(&file_name);
    let json = serde_json::to_string_pretty(&file_obj)
        .map_err(|e| AppError::Internal(format!("Could not serialize product list: {e}")))?;
    fs::write(&file_path, json)?;
    Ok(ExportProductListResult {
        file_name,
        file_path: file_path.to_string_lossy().to_string(),
        count,
    })
}

pub fn preview_import_from_business(
    conn: &Connection,
    target_business_id: i64,
    source_business_id: i64,
) -> AppResult<ProductImportPreview> {
    if target_business_id == source_business_id {
        return Err(AppError::Validation(
            "Choose a different business to copy products from.".into(),
        ));
    }
    let src = find_business(conn, source_business_id)?
        .ok_or_else(|| AppError::NotFound("Source business not found.".into()))?;
    let (skus, names) = existing_keys(conn, target_business_id)?;
    let prods = list_products(conn, source_business_id, None, false, "name")?;
    let candidates = prods
        .into_iter()
        .map(|p| {
            let dup = is_dup(&p.name, &p.sku, &skus, &names);
            ImportCandidate {
                name: p.name,
                default_price_centavos: p.default_price_centavos,
                sku: p.sku,
                category_name: p.category_name,
                unit: p.unit,
                sell_mode: p.sell_mode,
                low_stock_threshold: p.low_stock_threshold,
                notes: p.notes,
                stock_qty: p.stock_qty,
                stock_value_centavos: p.stock_value_centavos,
                is_duplicate: dup,
            }
        })
        .collect();
    Ok(ProductImportPreview {
        source_label: src.name.clone(),
        businesses: vec![ImportSourceBusiness {
            business_id: src.id,
            business_name: src.name,
            products: candidates,
        }],
    })
}

pub fn preview_import_from_backup(
    live_conn: &Connection,
    target_business_id: i64,
    backup_path: &Path,
) -> AppResult<ProductImportPreview> {
    backup::validate_backup_file_info(backup_path)?;
    let (skus, names) = existing_keys(live_conn, target_business_id)?;
    let src_conn = Connection::open_with_flags(backup_path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|_| AppError::Validation("Could not open backup file.".into()))?;

    let has_deleted_at: bool = src_conn
        .query_row(
            "SELECT COUNT(*) FROM pragma_table_info('products') WHERE name = 'deleted_at'",
            [],
            |r| r.get::<_, i64>(0),
        )
        .unwrap_or(0)
        > 0;
    let has_sell_mode: bool = src_conn
        .query_row(
            "SELECT COUNT(*) FROM pragma_table_info('products') WHERE name = 'sell_mode'",
            [],
            |r| r.get::<_, i64>(0),
        )
        .unwrap_or(0)
        > 0;

    let mut bstmt = src_conn.prepare("SELECT id, name FROM businesses ORDER BY id ASC")?;
    let biz_rows = bstmt.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))?;
    let mut businesses = Vec::new();
    for br in biz_rows {
        let (bid, bname) = br?;
        let del_filter = if has_deleted_at {
            "AND p.deleted_at IS NULL"
        } else {
            ""
        };
        let sell_mode_col = if has_sell_mode {
            "COALESCE(p.sell_mode, 'piece')"
        } else {
            "'piece'"
        };
        let sql = format!(
            "SELECT p.name, p.default_price_centavos, p.sku, c.name, p.unit, {sell_mode_col},
                    p.low_stock_threshold, p.notes, p.stock_qty, p.stock_value_centavos
             FROM products p
             LEFT JOIN categories c ON c.business_id = p.business_id AND c.id = p.category_id
             WHERE p.business_id = ?1 AND p.archived_at IS NULL {del_filter}
             ORDER BY lower(p.name) ASC"
        );
        let mut pstmt = src_conn.prepare(&sql)?;
        let prows = pstmt.query_map(params![bid], |r| {
            let name: String = r.get(0)?;
            let sku: Option<String> = r.get(2)?;
            let dup = is_dup(&name, &sku, &skus, &names);
            Ok(ImportCandidate {
                name,
                default_price_centavos: r.get(1)?,
                sku,
                category_name: r.get(3)?,
                unit: r.get(4)?,
                sell_mode: r.get(5)?,
                low_stock_threshold: r.get(6)?,
                notes: r.get(7)?,
                stock_qty: r.get(8)?,
                stock_value_centavos: r.get(9)?,
                is_duplicate: dup,
            })
        })?;
        let mut products = Vec::new();
        for pr in prows {
            products.push(pr?);
        }
        businesses.push(ImportSourceBusiness {
            business_id: bid,
            business_name: bname,
            products,
        });
    }
    let label = backup_path
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "Backup".into());
    Ok(ProductImportPreview {
        source_label: label,
        businesses,
    })
}

pub fn preview_import_from_list(
    live_conn: &Connection,
    target_business_id: i64,
    list_path: &Path,
) -> AppResult<ProductImportPreview> {
    let raw = fs::read_to_string(list_path).map_err(|_| {
        AppError::Validation("Could not read this file as an Ate Anne product list.".into())
    })?;
    let parsed: ProductListFile = serde_json::from_str(&raw).map_err(|_| {
        AppError::Validation(
            "This file is not an Ate Anne product list. Export a product list from Ate Anne first."
                .into(),
        )
    })?;
    if parsed.format != PRODUCT_LIST_FORMAT || parsed.version != PRODUCT_LIST_VERSION {
        return Err(AppError::Validation(
            "This file is not a supported Ate Anne product list format.".into(),
        ));
    }
    let (skus, names) = existing_keys(live_conn, target_business_id)?;
    let products = parsed
        .products
        .into_iter()
        .map(|p| {
            let dup = is_dup(&p.name, &p.sku, &skus, &names);
            ImportCandidate {
                name: p.name,
                default_price_centavos: p.default_price_centavos,
                sku: p.sku,
                category_name: p.category_name,
                unit: p.unit,
                sell_mode: p.sell_mode,
                low_stock_threshold: p.low_stock_threshold,
                notes: p.notes,
                stock_qty: p.stock_qty,
                stock_value_centavos: p.stock_value_centavos,
                is_duplicate: dup,
            }
        })
        .collect();
    Ok(ProductImportPreview {
        source_label: parsed.business_name.clone(),
        businesses: vec![ImportSourceBusiness {
            business_id: 0,
            business_name: parsed.business_name,
            products,
        }],
    })
}

pub fn import_products(
    db: &Database,
    input: ImportProductsInput,
) -> AppResult<ImportProductsResult> {
    if input.items.is_empty() {
        return Err(AppError::Validation(
            "Select at least one product to import.".into(),
        ));
    }
    // Safety copy before a large import when backed by a file
    if input.items.len() >= 10 && db.db_path().is_some() {
        let _ = backup::create_backup(db);
    }

    db.with_conn(|conn| {
        let now = Utc::now().to_rfc3339();
        let local_date = Local::now().format("%Y-%m-%d").to_string();
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let biz = find_business(&tx, input.business_id)?
            .ok_or_else(|| AppError::NotFound("Business not found.".into()))?;
        if biz.status != "active" {
            return Err(AppError::Conflict(
                "Cannot import products into an archived business.".into(),
            ));
        }

        let (mut skus, mut names) = existing_keys(&tx, input.business_id)?;
        let mut created_ids = Vec::new();
        let mut skipped_count = 0usize;

        for item in &input.items {
            let clean_name = item.name.trim();
            if clean_name.is_empty() {
                skipped_count += 1;
                continue;
            }
            if input.skip_duplicates && is_dup(clean_name, &item.sku, &skus, &names) {
                skipped_count += 1;
                continue;
            }
            let price = item.default_price_centavos.max(0);
            let qty = if input.include_stock {
                item.stock_qty.max(0)
            } else {
                0
            };
            let cost = if input.include_stock && qty > 0 {
                item.stock_value_centavos.max(0)
            } else {
                0
            };
            let category_id = match item.category_name {
                Some(ref c) => find_or_create_category(&tx, input.business_id, c)?,
                None => None,
            };
            let clean_sku = item
                .sku
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string);
            let clean_unit = item
                .unit
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string);
            let clean_notes = item
                .notes
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string);

            tx.execute(
                "INSERT INTO products (
                    business_id, name, sku, category_id, unit,
                    default_price_centavos, low_stock_threshold, notes,
                    stock_qty, stock_value_centavos, opening_done
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
                params![
                    input.business_id,
                    clean_name,
                    clean_sku,
                    category_id,
                    clean_unit,
                    price,
                    item.low_stock_threshold.map(|v| v.max(0)),
                    clean_notes,
                    qty,
                    cost,
                    if qty > 0 { 1 } else { 0 },
                ],
            )?;
            let pid = tx.last_insert_rowid();
            if qty > 0 {
                insert_stock_movement(
                    &tx,
                    &NewStockMovement {
                        business_id: input.business_id,
                        product_id: pid,
                        movement_type: "opening",
                        qty_delta: qty,
                        value_delta_centavos: cost,
                        qty_before: 0,
                        qty_after: qty,
                        value_after_centavos: cost,
                        ref_table: None,
                        ref_id: None,
                        reverses_movement_id: None,
                        note: Some("Imported starting stock"),
                        occurred_at: &now,
                        local_date: &local_date,
                    },
                )?;
            }
            names.insert(norm_key(clean_name));
            if let Some(ref s) = clean_sku {
                skus.insert(norm_key(s));
            }
            created_ids.push(pid);
        }

        tx.commit()?;
        let mut products = Vec::with_capacity(created_ids.len());
        for id in created_ids {
            if let Some(p) = find_product(conn, input.business_id, id)? {
                products.push(p);
            }
        }
        Ok(ImportProductsResult {
            imported_count: products.len(),
            skipped_count,
            products,
        })
    })
}

/// Auto-detect whether the picked file is an Ate Anne SQLite backup (`SQLite format 3\0`)
/// or an Ate Anne product list JSON (`ate-anne-products`), regardless of filename or extension.
pub fn preview_import_from_any_file(
    conn: &Connection,
    target_business_id: i64,
    file_path: &Path,
) -> AppResult<ProductImportPreview> {
    let bytes = fs::read(file_path)
        .map_err(|e| AppError::Validation(format!("Could not read selected file: {e}")))?;
    if bytes.len() >= 16 && &bytes[..16] == b"SQLite format 3\0" {
        return preview_import_from_backup(conn, target_business_id, file_path);
    }
    let trimmed = bytes.iter().copied().find(|b| !b.is_ascii_whitespace());
    if trimmed == Some(b'{') {
        return preview_import_from_list(conn, target_business_id, file_path);
    }
    Err(AppError::Validation(
        "Unrecognized file. Choose an Ate Anne backup (.sqlite) or product list (.ateanne-products.json)."
            .into(),
    ))
}
