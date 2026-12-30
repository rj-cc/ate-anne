use crate::error::{AppError, AppResult};
use crate::mobile_bridge::{self, ShareResult};
use crate::services::sales::{self, RecordSaleInput, SalesListResponse};
use crate::storage::connection::Database;
use crate::storage::sales::SaleDetail;
use tauri::{AppHandle, State};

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
pub async fn get_sales_list(
    db: State<'_, Database>,
    business_id: i64,
    search: Option<String>,
    month: Option<String>,
    limit: Option<i64>,
    offset: Option<i64>,
    include_replaced: Option<bool>,
) -> AppResult<SalesListResponse> {
    run_db(db, move |conn| {
        sales::get_sales_list(
            conn,
            business_id,
            search.as_deref(),
            month.as_deref(),
            limit,
            offset,
            include_replaced.unwrap_or(false),
        )
    })
    .await
}

#[tauri::command]
pub async fn get_sale_detail(
    db: State<'_, Database>,
    business_id: i64,
    sale_id: i64,
) -> AppResult<SaleDetail> {
    run_db(db, move |conn| {
        sales::get_sale_detail(conn, business_id, sale_id)
    })
    .await
}

#[tauri::command]
pub async fn record_sale(db: State<'_, Database>, input: RecordSaleInput) -> AppResult<SaleDetail> {
    run_db(db, move |conn| sales::record_sale(conn, input)).await
}

#[tauri::command]
pub async fn void_sale(
    db: State<'_, Database>,
    business_id: i64,
    sale_id: i64,
    reason: String,
) -> AppResult<SaleDetail> {
    run_db(db, move |conn| {
        sales::void_sale(conn, business_id, sale_id, &reason)
    })
    .await
}

#[tauri::command]
pub async fn share_receipt_text(
    app: AppHandle,
    title: String,
    text: String,
) -> AppResult<ShareResult> {
    let app_clone = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        mobile_bridge::share_text(&app_clone, &title, &text)
    })
    .await
    .map_err(|e| AppError::Internal(format!("Background task failed: {e}")))?
}

#[tauri::command]
pub async fn collect_credit_payment(
    db: State<'_, Database>,
    input: sales::CollectCreditInput,
) -> AppResult<SaleDetail> {
    run_db(db, move |conn| sales::collect_credit_payment(conn, input)).await
}

#[tauri::command]
pub async fn list_pending_payments(
    db: State<'_, Database>,
    business_id: i64,
) -> AppResult<sales::PendingPayments> {
    run_db(db, move |conn| {
        sales::list_pending_payments(conn, business_id)
    })
    .await
}

#[tauri::command]
pub async fn list_customer_names(
    db: State<'_, Database>,
    business_id: i64,
) -> AppResult<Vec<String>> {
    run_db(db, move |conn| {
        sales::list_customer_names(conn, business_id)
    })
    .await
}

#[tauri::command]
pub async fn open_releases_page(
    app: AppHandle,
) -> AppResult<crate::mobile_bridge::OpenReleasesResult> {
    tauri::async_runtime::spawn_blocking(move || crate::mobile_bridge::open_releases_page(&app))
        .await
        .map_err(|e| AppError::Internal(format!("Background task failed: {e}")))?
}
