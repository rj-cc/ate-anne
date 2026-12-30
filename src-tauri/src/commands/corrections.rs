use crate::error::{AppError, AppResult};
use crate::services::corrections::{
    self, CorrectCreditPaymentInput, CorrectExpenseInput, CorrectOwnerEntryInput, CorrectSaleInput,
    CorrectStockInInput, CorrectTransferInput, CorrectionResult,
};
use crate::storage::connection::Database;
use tauri::State;

async fn run_db<F, T>(db: State<'_, Database>, f: F) -> AppResult<T>
where
    F: FnOnce(&mut rusqlite::Connection) -> AppResult<T> + Send + 'static,
    T: Send + 'static,
{
    let db_ref = db.inner().clone();
    tauri::async_runtime::spawn_blocking(move || db_ref.with_conn(f))
        .await
        .map_err(|e| AppError::Internal(format!("Background task failed: {e}")))?
}

#[tauri::command]
pub async fn correct_sale(
    db: State<'_, Database>,
    input: CorrectSaleInput,
) -> AppResult<CorrectionResult> {
    run_db(db, move |conn| corrections::correct_sale(conn, input)).await
}

#[tauri::command]
pub async fn correct_credit_payment(
    db: State<'_, Database>,
    input: CorrectCreditPaymentInput,
) -> AppResult<CorrectionResult> {
    run_db(db, move |conn| {
        corrections::correct_credit_payment(conn, input)
    })
    .await
}

#[tauri::command]
pub async fn correct_stock_in(
    db: State<'_, Database>,
    input: CorrectStockInInput,
) -> AppResult<CorrectionResult> {
    run_db(db, move |conn| corrections::correct_stock_in(conn, input)).await
}

#[tauri::command]
pub async fn correct_expense(
    db: State<'_, Database>,
    input: CorrectExpenseInput,
) -> AppResult<CorrectionResult> {
    run_db(db, move |conn| corrections::correct_expense(conn, input)).await
}

#[tauri::command]
pub async fn correct_transfer(
    db: State<'_, Database>,
    input: CorrectTransferInput,
) -> AppResult<CorrectionResult> {
    run_db(db, move |conn| corrections::correct_transfer(conn, input)).await
}

#[tauri::command]
pub async fn correct_owner_entry(
    db: State<'_, Database>,
    input: CorrectOwnerEntryInput,
) -> AppResult<CorrectionResult> {
    run_db(db, move |conn| {
        corrections::correct_owner_entry(conn, input)
    })
    .await
}
