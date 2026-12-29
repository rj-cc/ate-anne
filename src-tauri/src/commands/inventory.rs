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
