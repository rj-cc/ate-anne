use crate::error::{AppError, AppResult};
use crate::services::business::{self, CreateBusinessInput, StartupState, UpdateBusinessInput};
use crate::storage::business::{self as storage_biz, Business, BusinessDetail};
use crate::storage::connection::Database;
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
pub async fn get_startup_state(db: State<'_, Database>) -> AppResult<StartupState> {
    run_db(db, |conn| business::get_startup_state(conn)).await
}

#[tauri::command]
pub async fn list_businesses(
    db: State<'_, Database>,
    include_archived: Option<bool>,
) -> AppResult<Vec<Business>> {
    let include = include_archived.unwrap_or(false);
    run_db(db, move |conn| storage_biz::list_businesses(conn, include)).await
}

#[tauri::command]
pub async fn get_business_detail(
    db: State<'_, Database>,
    business_id: i64,
) -> AppResult<BusinessDetail> {
    run_db(db, move |conn| {
        business::get_business_detail(conn, business_id)
    })
    .await
}

#[tauri::command]
pub async fn create_business(
    db: State<'_, Database>,
    input: CreateBusinessInput,
) -> AppResult<BusinessDetail> {
    run_db(db, move |conn| business::create_business(conn, input)).await
}

#[tauri::command]
pub async fn update_business(
    db: State<'_, Database>,
    input: UpdateBusinessInput,
) -> AppResult<BusinessDetail> {
    run_db(db, move |conn| business::update_business(conn, input)).await
}

#[tauri::command]
pub async fn archive_business(db: State<'_, Database>, business_id: i64) -> AppResult<Business> {
    run_db(db, move |conn| {
        business::archive_business(conn, business_id)
    })
    .await
}

#[tauri::command]
pub async fn restore_business(
    db: State<'_, Database>,
    business_id: i64,
) -> AppResult<BusinessDetail> {
    run_db(db, move |conn| {
        business::restore_business(conn, business_id)
    })
    .await
}

#[tauri::command]
pub async fn switch_business(
    db: State<'_, Database>,
    business_id: i64,
) -> AppResult<BusinessDetail> {
    run_db(db, move |conn| business::switch_business(conn, business_id)).await
}

#[tauri::command]
pub async fn set_app_theme(db: State<'_, Database>, theme: String) -> AppResult<String> {
    run_db(db, move |conn| business::set_theme(conn, &theme)).await
}

#[tauri::command]
pub async fn get_app_language(db: State<'_, Database>) -> AppResult<String> {
    run_db(db, |conn| business::get_app_language(conn)).await
}

#[tauri::command]
pub async fn set_app_language(db: State<'_, Database>, language: String) -> AppResult<String> {
    run_db(db, move |conn| business::set_app_language(conn, &language)).await
}
