use crate::error::{AppError, AppResult};
use crate::services::inventory::{
    self, AdjustStockInput, CreateProductInput, DamagedLostInput, InventoryOverview,
    OpeningStockInput, ProductDetail, UpdateProductInput,
};
use crate::storage::connection::Database;
use crate::storage::inventory::Product;
use tauri::State;

async fn run_db<F, T>(db: State<'_, Database>, f: F) -> AppResult<T>
where
    F: FnOnce(&mut rusqlite::Connection) -> AppResult<T> + Send + 'static,
    T: Send + 'static,
{
    let db = db.inner().clone();
    tauri::async_runtime::spawn_blocking(move || db.with_conn(f))
        .await
        .map_err(|e| AppError::Internal(format!("Background task failed: {e}")))?
}

#[tauri::command]
pub async fn get_inventory_overview(
    db: State<'_, Database>,
    business_id: i64,
    search: Option<String>,
    sort_by: Option<String>,
    include_archived: Option<bool>,
) -> AppResult<InventoryOverview> {
    let inc = include_archived.unwrap_or(false);
    run_db(db, move |conn| {
        inventory::get_inventory_overview(
            conn,
            business_id,
            search.as_deref(),
            sort_by.as_deref(),
            inc,
        )
    })
    .await
}

#[tauri::command]
pub async fn get_product_detail(
    db: State<'_, Database>,
    business_id: i64,
    product_id: i64,
) -> AppResult<ProductDetail> {
    run_db(db, move |conn| {
        inventory::get_product_detail(conn, business_id, product_id)
    })
    .await
}

#[tauri::command]
pub async fn create_product(
    db: State<'_, Database>,
    input: CreateProductInput,
) -> AppResult<Product> {
    run_db(db, move |conn| inventory::create_product(conn, input)).await
}

#[tauri::command]
pub async fn update_product(
    db: State<'_, Database>,
    input: UpdateProductInput,
) -> AppResult<Product> {
    run_db(db, move |conn| inventory::update_product(conn, input)).await
}

#[tauri::command]
pub async fn archive_product(
    db: State<'_, Database>,
    business_id: i64,
    product_id: i64,
) -> AppResult<Product> {
    run_db(db, move |conn| {
        inventory::archive_product(conn, business_id, product_id)
    })
    .await
}

#[tauri::command]
pub async fn restore_product(
    db: State<'_, Database>,
    business_id: i64,
    product_id: i64,
) -> AppResult<Product> {
    run_db(db, move |conn| {
        inventory::restore_product(conn, business_id, product_id)
    })
    .await
}

#[tauri::command]
pub async fn set_opening_stock(
    db: State<'_, Database>,
    input: OpeningStockInput,
) -> AppResult<ProductDetail> {
    run_db(db, move |conn| inventory::set_opening_stock(conn, input)).await
}

#[tauri::command]
pub async fn adjust_stock(
    db: State<'_, Database>,
    input: AdjustStockInput,
) -> AppResult<ProductDetail> {
    run_db(db, move |conn| inventory::adjust_stock(conn, input)).await
}

#[tauri::command]
pub async fn record_damaged_lost(
    db: State<'_, Database>,
    input: DamagedLostInput,
) -> AppResult<ProductDetail> {
    run_db(db, move |conn| inventory::record_damaged_lost(conn, input)).await
}

#[tauri::command]
pub async fn delete_product(
    db: State<'_, Database>,
    business_id: i64,
    product_id: i64,
) -> AppResult<inventory::DeleteProductResult> {
    run_db(db, move |conn| {
        inventory::delete_product(conn, business_id, product_id)
    })
    .await
}

#[tauri::command]
pub async fn create_products_batch(
    db: State<'_, Database>,
    input: inventory::CreateProductsBatchInput,
) -> AppResult<Vec<Product>> {
    run_db(db, move |conn| {
        inventory::create_products_batch(conn, input)
    })
    .await
}

#[tauri::command]
pub async fn export_product_list(
    app: tauri::AppHandle,
    db: State<'_, Database>,
    business_id: i64,
) -> AppResult<crate::services::import::ExportProductListResult> {
    let db_ref = db.inner().clone();
    let app_clone = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let res = db_ref.with_conn(|conn| {
            crate::services::import::export_product_list(conn, &db_ref.data_dir(), business_id)
        })?;
        if crate::mobile_bridge::is_android() {
            let _ = crate::mobile_bridge::save_file_via_saf(
                &app_clone,
                &res.file_path,
                &res.file_name,
                "application/json",
                "",
            );
        }
        Ok(res)
    })
    .await
    .map_err(|e| AppError::Internal(format!("Background task failed: {e}")))?
}

#[tauri::command]
pub async fn preview_import_from_business(
    db: State<'_, Database>,
    target_business_id: i64,
    source_business_id: i64,
) -> AppResult<crate::services::import::ProductImportPreview> {
    run_db(db, move |conn| {
        crate::services::import::preview_import_from_business(
            conn,
            target_business_id,
            source_business_id,
        )
    })
    .await
}

#[tauri::command]
pub async fn preview_import_from_file(
    app: tauri::AppHandle,
    db: State<'_, Database>,
    target_business_id: i64,
    kind: String,
    file_path: Option<String>,
) -> AppResult<crate::services::import::ProductImportPreview> {
    let db_ref = db.inner().clone();
    let app_clone = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let picked_path = match file_path {
            Some(p) if !p.trim().is_empty() => std::path::PathBuf::from(p),
            _ => {
                let picked = crate::mobile_bridge::pick_file_via_saf(&app_clone, "*/*")?;
                if picked.cancelled {
                    return Err(AppError::Validation("File selection was cancelled.".into()));
                }
                std::path::PathBuf::from(
                    picked
                        .local_path
                        .ok_or_else(|| AppError::Validation("No file was selected.".into()))?,
                )
            }
        };
        let _ = kind;
        db_ref.with_conn(|conn| {
            crate::services::import::preview_import_from_any_file(
                conn,
                target_business_id,
                &picked_path,
            )
        })
    })
    .await
    .map_err(|e| AppError::Internal(format!("Background task failed: {e}")))?
}

#[tauri::command]
pub async fn import_products(
    db: State<'_, Database>,
    input: crate::services::import::ImportProductsInput,
) -> AppResult<crate::services::import::ImportProductsResult> {
    let db_ref = db.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        crate::services::import::import_products(&db_ref, input)
    })
    .await
    .map_err(|e| AppError::Internal(format!("Background task failed: {e}")))?
}

#[tauri::command]
pub async fn update_product_price(
    db: State<'_, Database>,
    business_id: i64,
    product_id: i64,
    default_price_centavos: i64,
) -> AppResult<Product> {
    run_db(db, move |conn| {
        inventory::update_product_price(conn, business_id, product_id, default_price_centavos)
    })
    .await
}
