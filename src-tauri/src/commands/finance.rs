use crate::error::{AppError, AppResult};
use crate::services::finance::{
    self, AdjustBalanceInput, CashBankOverview, CreateAccountInput, OwnerMoneyOverview,
    RecordExpenseInput, RecordOwnerEntryInput, RecordStockInInput, RecordTransferInput,
};
use crate::storage::business::Account;
use crate::storage::connection::Database;
use crate::storage::finance::{
    list_expenses, ExpenseRecord, OwnerEntryRecord, StockInDetail, TransferRecord,
};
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
pub async fn get_cash_bank_overview(
    db: State<'_, Database>,
    business_id: i64,
    account_id: Option<i64>,
) -> AppResult<CashBankOverview> {
    run_db(db, move |conn| {
        finance::get_cash_bank_overview(conn, business_id, account_id)
    })
    .await
}

#[tauri::command]
pub async fn create_account(
    db: State<'_, Database>,
    input: CreateAccountInput,
) -> AppResult<Account> {
    run_db(db, move |conn| finance::create_account(conn, input)).await
}

#[tauri::command]
pub async fn adjust_balance(
    db: State<'_, Database>,
    input: AdjustBalanceInput,
) -> AppResult<Account> {
    run_db(db, move |conn| finance::adjust_balance(conn, input)).await
}

#[tauri::command]
pub async fn record_stock_in(
    db: State<'_, Database>,
    input: RecordStockInInput,
) -> AppResult<StockInDetail> {
    run_db(db, move |conn| finance::record_stock_in(conn, input)).await
}

#[tauri::command]
pub async fn get_stock_in_detail(
    db: State<'_, Database>,
    business_id: i64,
    stock_in_id: i64,
) -> AppResult<StockInDetail> {
    run_db(db, move |conn| {
        finance::get_stock_in_detail(conn, business_id, stock_in_id)
    })
    .await
}

#[tauri::command]
pub async fn void_stock_in(
    db: State<'_, Database>,
    business_id: i64,
    stock_in_id: i64,
    reason: String,
) -> AppResult<StockInDetail> {
    run_db(db, move |conn| {
        finance::void_stock_in(conn, business_id, stock_in_id, &reason)
    })
    .await
}

#[tauri::command]
pub async fn get_expenses(
    db: State<'_, Database>,
    business_id: i64,
) -> AppResult<Vec<ExpenseRecord>> {
    run_db(db, move |conn| list_expenses(conn, business_id, 100)).await
}

#[tauri::command]
pub async fn record_expense(
    db: State<'_, Database>,
    input: RecordExpenseInput,
) -> AppResult<ExpenseRecord> {
    run_db(db, move |conn| finance::record_expense(conn, input)).await
}

#[tauri::command]
pub async fn void_expense(
    db: State<'_, Database>,
    business_id: i64,
    expense_id: i64,
) -> AppResult<()> {
    run_db(db, move |conn| {
        finance::void_expense(conn, business_id, expense_id)
    })
    .await
}

#[tauri::command]
pub async fn get_owner_money(
    db: State<'_, Database>,
    business_id: i64,
) -> AppResult<OwnerMoneyOverview> {
    run_db(db, move |conn| {
        finance::get_owner_money_overview(conn, business_id)
    })
    .await
}

#[tauri::command]
pub async fn record_owner_entry(
    db: State<'_, Database>,
    input: RecordOwnerEntryInput,
) -> AppResult<OwnerEntryRecord> {
    run_db(db, move |conn| finance::record_owner_entry(conn, input)).await
}

#[tauri::command]
pub async fn void_owner_entry(
    db: State<'_, Database>,
    business_id: i64,
    entry_id: i64,
) -> AppResult<()> {
    run_db(db, move |conn| {
        finance::void_owner_entry(conn, business_id, entry_id)
    })
    .await
}

#[tauri::command]
pub async fn record_transfer(
    db: State<'_, Database>,
    input: RecordTransferInput,
) -> AppResult<TransferRecord> {
    run_db(db, move |conn| finance::record_transfer(conn, input)).await
}

#[tauri::command]
pub async fn void_transfer(
    db: State<'_, Database>,
    business_id: i64,
    transfer_id: i64,
) -> AppResult<()> {
    run_db(db, move |conn| {
        finance::void_transfer(conn, business_id, transfer_id)
    })
    .await
}

#[tauri::command]
pub async fn delete_account(
    db: State<'_, Database>,
    business_id: i64,
    account_id: i64,
) -> AppResult<finance::DeleteAccountResult> {
    run_db(db, move |conn| {
        finance::delete_account(conn, business_id, account_id)
    })
    .await
}

#[tauri::command]
pub async fn set_starting_balances(
    db: State<'_, Database>,
    input: finance::SetStartingBalancesInput,
) -> AppResult<Vec<Account>> {
    run_db(db, move |conn| finance::set_starting_balances(conn, input)).await
}

#[tauri::command]
pub async fn check_void_balance_impact(
    db: State<'_, Database>,
    business_id: i64,
    ref_table: String,
    ref_id: i64,
) -> AppResult<Vec<crate::storage::money::VoidBalanceWarning>> {
    run_db(db, move |conn| {
        crate::storage::money::check_void_balance_impact(conn, business_id, &ref_table, ref_id)
    })
    .await
}
