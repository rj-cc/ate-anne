pub mod backup;
pub mod commands;
pub mod domain;
pub mod error;
pub mod export;
pub mod mobile_bridge;
pub mod services;
pub mod storage;

use crate::storage::connection::Database;
use std::path::PathBuf;
use tauri::Manager;

fn resolve_db_path(app: &tauri::App) -> Result<PathBuf, Box<dyn std::error::Error>> {
    if let Ok(override_dir) = std::env::var("ATE_ANNE_DATA_DIR") {
        let trimmed = override_dir.trim();
        if !trimmed.is_empty() {
            return Ok(PathBuf::from(trimmed).join("ate_anne.sqlite"));
        }
    }
    let dir = app.path().app_data_dir()?;
    Ok(dir.join("ate_anne.sqlite"))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(mobile_bridge::init_storage_plugin())
        .setup(|app| {
            let db_path = resolve_db_path(app)?;
            let db = Database::open_file(&db_path)?;
            app.manage(db);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::business::get_startup_state,
            commands::business::get_app_language,
            commands::business::set_app_language,
            commands::business::list_businesses,
            commands::business::get_business_detail,
            commands::business::create_business,
            commands::business::update_business,
            commands::business::archive_business,
            commands::business::restore_business,
            commands::business::switch_business,
            commands::business::set_app_theme,
            commands::inventory::get_inventory_overview,
            commands::inventory::get_product_detail,
            commands::inventory::create_product,
            commands::inventory::update_product,
            commands::inventory::update_product_price,
            commands::inventory::archive_product,
            commands::inventory::restore_product,
            commands::inventory::delete_product,
            commands::inventory::create_products_batch,
            commands::inventory::export_product_list,
            commands::inventory::preview_import_from_business,
            commands::inventory::preview_import_from_file,
            commands::inventory::import_products,
            commands::inventory::set_opening_stock,
            commands::inventory::adjust_stock,
            commands::inventory::record_damaged_lost,
            commands::sales::get_sales_list,
            commands::sales::get_sale_detail,
            commands::sales::record_sale,
            commands::sales::void_sale,
            commands::sales::collect_credit_payment,
            commands::sales::list_pending_payments,
            commands::sales::list_customer_names,
            commands::sales::share_receipt_text,
            commands::sales::open_releases_page,
            commands::corrections::correct_sale,
            commands::corrections::correct_credit_payment,
            commands::corrections::correct_stock_in,
            commands::corrections::correct_expense,
            commands::corrections::correct_transfer,
            commands::corrections::correct_owner_entry,
            commands::lock::get_lock_status,
            commands::lock::authenticate_biometric,
            commands::lock::authenticate_device_credential,
            commands::lock::set_lock_enabled,
            commands::finance::get_cash_bank_overview,
            commands::finance::create_account,
            commands::finance::adjust_balance,
            commands::finance::delete_account,
            commands::finance::set_starting_balances,
            commands::finance::check_void_balance_impact,
            commands::finance::record_stock_in,
            commands::finance::get_stock_in_detail,
            commands::finance::void_stock_in,
            commands::finance::get_expenses,
            commands::finance::record_expense,
            commands::finance::void_expense,
            commands::finance::get_owner_money,
            commands::finance::record_owner_entry,
            commands::finance::void_owner_entry,
            commands::finance::record_transfer,
            commands::finance::void_transfer,
            commands::reports::get_dashboard_summary,
            commands::reports::get_report_summary,
            commands::reports::export_business_csv,
            commands::backup::create_backup,
            commands::backup::save_backup_via_saf,
            commands::backup::pick_backup_file,
            commands::backup::cancel_staged_backup,
            commands::backup::list_backups,
            commands::backup::get_backup_status,
            commands::backup::run_integrity_check,
            commands::backup::restore_backup,
            commands::backup::share_backup_file,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Ate Anne");
}
