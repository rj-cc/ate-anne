//! Dev-only HTTP bridge for automated end-to-end UI testing against the real Rust + SQLite backend.
//! Cargo examples are never compiled into the Ate Anne desktop or Android release builds.

use ate_anne_lib::backup;
use ate_anne_lib::error::{AppError, AppResult};
use ate_anne_lib::services::{business, corrections, finance, import, inventory, reports, sales};
use ate_anne_lib::storage::connection::Database;
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::path::PathBuf;

fn dispatch(db: &Database, cmd: &str, args: Value) -> AppResult<Value> {
    let v = match cmd {
        "get_startup_state" => json!(db.with_conn(|c| business::get_startup_state(c))?),
        "list_businesses" => {
            let include_archived = args["includeArchived"].as_bool().unwrap_or(false);
            json!(
                db.with_conn(|c| ate_anne_lib::storage::business::list_businesses(
                    c,
                    include_archived
                ))?
            )
        }
        "get_business_detail" => {
            let id = args["businessId"].as_i64().unwrap();
            json!(db.with_conn(|c| business::switch_business(c, id))?)
        }
        "create_business" => {
            let input: business::CreateBusinessInput =
                serde_json::from_value(args["input"].clone())
                    .map_err(|e| AppError::Validation(e.to_string()))?;
            json!(db.with_conn(|c| business::create_business(c, input))?)
        }
        "update_business" => {
            let input: business::UpdateBusinessInput =
                serde_json::from_value(args["input"].clone())
                    .map_err(|e| AppError::Validation(e.to_string()))?;
            json!(db.with_conn(|c| business::update_business(c, input))?)
        }
        "archive_business" => {
            let id = args["businessId"].as_i64().unwrap();
            json!(db.with_conn(|c| business::archive_business(c, id))?)
        }
        "restore_business" => {
            let id = args["businessId"].as_i64().unwrap();
            json!(db.with_conn(|c| business::restore_business(c, id))?)
        }
        "switch_business" => {
            let id = args["businessId"].as_i64().unwrap();
            json!(db.with_conn(|c| business::switch_business(c, id))?)
        }
        "set_app_theme" => {
            let theme = args["theme"].as_str().unwrap_or("system").to_string();
            json!(db.with_conn(|c| business::set_theme(c, &theme))?)
        }
        "get_inventory_overview" => {
            let business_id = args["businessId"].as_i64().unwrap();
            let search = args["search"].as_str().map(|s| s.to_string());
            let sort_by = args["sortBy"].as_str().map(|s| s.to_string());
            let include_archived = args["includeArchived"].as_bool().unwrap_or(false);
            json!(db.with_conn(|c| inventory::get_inventory_overview(
                c,
                business_id,
                search.as_deref(),
                sort_by.as_deref(),
                include_archived
            ))?)
        }
        "get_product_detail" => {
            let business_id = args["businessId"].as_i64().unwrap();
            let product_id = args["productId"].as_i64().unwrap();
            json!(db.with_conn(|c| inventory::get_product_detail(c, business_id, product_id))?)
        }
        "create_product" => {
            let input: inventory::CreateProductInput =
                serde_json::from_value(args["input"].clone())
                    .map_err(|e| AppError::Validation(e.to_string()))?;
            json!(db.with_conn(|c| inventory::create_product(c, input))?)
        }
        "update_product" => {
            let input: inventory::UpdateProductInput =
                serde_json::from_value(args["input"].clone())
                    .map_err(|e| AppError::Validation(e.to_string()))?;
            json!(db.with_conn(|c| inventory::update_product(c, input))?)
        }
        "set_opening_stock" => {
            let input: inventory::OpeningStockInput = serde_json::from_value(args["input"].clone())
                .map_err(|e| AppError::Validation(e.to_string()))?;
            json!(db.with_conn(|c| inventory::set_opening_stock(c, input))?)
        }
        "adjust_stock" => {
            let input: inventory::AdjustStockInput = serde_json::from_value(args["input"].clone())
                .map_err(|e| AppError::Validation(e.to_string()))?;
            json!(db.with_conn(|c| inventory::adjust_stock(c, input))?)
        }
        "update_product_price" => {
            let business_id = args["businessId"]
                .as_i64()
                .ok_or_else(|| AppError::Validation("Missing businessId".to_string()))?;
            let product_id = args["productId"]
                .as_i64()
                .ok_or_else(|| AppError::Validation("Missing productId".to_string()))?;
            let default_price_centavos = args["defaultPriceCentavos"]
                .as_i64()
                .ok_or_else(|| AppError::Validation("Missing defaultPriceCentavos".to_string()))?;
            json!(db.with_conn(|c| {
                inventory::update_product_price(c, business_id, product_id, default_price_centavos)
            })?)
        }
        "get_app_language" => {
            json!(db.with_conn(|c| business::get_app_language(c))?)
        }
        "set_app_language" => {
            let language = args["language"]
                .as_str()
                .ok_or_else(|| AppError::Validation("Missing language".to_string()))?
                .to_string();
            json!(db.with_conn(|c| business::set_app_language(c, &language))?)
        }
        "record_damaged_lost" => {
            let input: inventory::DamagedLostInput = serde_json::from_value(args["input"].clone())
                .map_err(|e| AppError::Validation(e.to_string()))?;
            json!(db.with_conn(|c| inventory::record_damaged_lost(c, input))?)
        }
        "get_sales_list" => {
            let business_id = args["businessId"].as_i64().unwrap();
            let search = args["search"].as_str().map(|s| s.to_string());
            let month = args["month"].as_str().map(|s| s.to_string());
            let limit = args["limit"].as_i64();
            let offset = args["offset"].as_i64();
            let include_replaced = args["includeReplaced"].as_bool().unwrap_or(false);
            json!(db.with_conn(|c| sales::get_sales_list(
                c,
                business_id,
                search.as_deref(),
                month.as_deref(),
                limit,
                offset,
                include_replaced
            ))?)
        }
        "get_sale_detail" => {
            let business_id = args["businessId"].as_i64().unwrap();
            let sale_id = args["saleId"].as_i64().unwrap();
            json!(db.with_conn(|c| sales::get_sale_detail(c, business_id, sale_id))?)
        }
        "record_sale" => {
            let input: sales::RecordSaleInput = serde_json::from_value(args["input"].clone())
                .map_err(|e| AppError::Validation(e.to_string()))?;
            json!(db.with_conn(|c| sales::record_sale(c, input))?)
        }
        "void_sale" => {
            let business_id = args["businessId"].as_i64().unwrap();
            let sale_id = args["saleId"].as_i64().unwrap();
            let reason = args["reason"].as_str().unwrap_or("").to_string();
            json!(db.with_conn(|c| sales::void_sale(c, business_id, sale_id, &reason))?)
        }
        "collect_credit_payment" => {
            let input: sales::CollectCreditInput = serde_json::from_value(args["input"].clone())
                .map_err(|e| AppError::Validation(e.to_string()))?;
            json!(db.with_conn(|c| sales::collect_credit_payment(c, input))?)
        }
        "list_pending_payments" => {
            let business_id = args["businessId"].as_i64().unwrap();
            json!(db.with_conn(|c| sales::list_pending_payments(c, business_id))?)
        }
        "list_customer_names" => {
            let business_id = args["businessId"].as_i64().unwrap();
            json!(db.with_conn(|c| sales::list_customer_names(c, business_id))?)
        }
        "delete_product" => {
            let business_id = args["businessId"].as_i64().unwrap();
            let product_id = args["productId"].as_i64().unwrap();
            json!(db.with_conn(|c| inventory::delete_product(c, business_id, product_id))?)
        }
        "delete_account" => {
            let business_id = args["businessId"].as_i64().unwrap();
            let account_id = args["accountId"].as_i64().unwrap();
            json!(db.with_conn(|c| finance::delete_account(c, business_id, account_id))?)
        }
        "create_products_batch" => {
            let input: inventory::CreateProductsBatchInput =
                serde_json::from_value(args["input"].clone())
                    .map_err(|e| AppError::Validation(e.to_string()))?;
            json!(db.with_conn(|c| inventory::create_products_batch(c, input))?)
        }
        "export_product_list" => {
            let business_id = args["businessId"].as_i64().unwrap();
            json!(db.with_conn(|c| import::export_product_list(c, &db.data_dir(), business_id))?)
        }
        "preview_import_from_business" => {
            let target = args["targetBusinessId"].as_i64().unwrap();
            let source = args["sourceBusinessId"].as_i64().unwrap();
            json!(db.with_conn(|c| import::preview_import_from_business(c, target, source))?)
        }
        "preview_import_from_file" => {
            let target = args["targetBusinessId"].as_i64().unwrap();
            let kind = args["kind"].as_str().unwrap_or("");
            let file_path = args["filePath"]
                .as_str()
                .ok_or_else(|| AppError::Validation("filePath required".into()))?;
            let p = std::path::Path::new(file_path);
            json!(db.with_conn(|c| match kind {
                "backup" => import::preview_import_from_backup(c, target, p),
                "list" => import::preview_import_from_list(c, target, p),
                _ => Err(AppError::Validation("Unknown import source".into())),
            })?)
        }
        "import_products" => {
            let input: import::ImportProductsInput = serde_json::from_value(args["input"].clone())
                .map_err(|e| AppError::Validation(e.to_string()))?;
            json!(import::import_products(db, input)?)
        }
        "set_starting_balances" => {
            let input: finance::SetStartingBalancesInput =
                serde_json::from_value(args["input"].clone())
                    .map_err(|e| AppError::Validation(e.to_string()))?;
            json!(db.with_conn(|c| finance::set_starting_balances(c, input))?)
        }
        "check_void_balance_impact" => {
            let business_id = args["businessId"].as_i64().unwrap();
            let ref_table = args["refTable"].as_str().unwrap_or("");
            let ref_id = args["refId"].as_i64().unwrap();
            json!(
                db.with_conn(|c| ate_anne_lib::storage::money::check_void_balance_impact(
                    c,
                    business_id,
                    ref_table,
                    ref_id
                ))?
            )
        }
        "correct_sale" => {
            let input: corrections::CorrectSaleInput =
                serde_json::from_value(args["input"].clone())
                    .map_err(|e| AppError::Validation(e.to_string()))?;
            json!(db.with_conn(|c| corrections::correct_sale(c, input))?)
        }
        "correct_credit_payment" => {
            let input: corrections::CorrectCreditPaymentInput =
                serde_json::from_value(args["input"].clone())
                    .map_err(|e| AppError::Validation(e.to_string()))?;
            json!(db.with_conn(|c| corrections::correct_credit_payment(c, input))?)
        }
        "correct_stock_in" => {
            let input: corrections::CorrectStockInInput =
                serde_json::from_value(args["input"].clone())
                    .map_err(|e| AppError::Validation(e.to_string()))?;
            json!(db.with_conn(|c| corrections::correct_stock_in(c, input))?)
        }
        "correct_expense" => {
            let input: corrections::CorrectExpenseInput =
                serde_json::from_value(args["input"].clone())
                    .map_err(|e| AppError::Validation(e.to_string()))?;
            json!(db.with_conn(|c| corrections::correct_expense(c, input))?)
        }
        "correct_transfer" => {
            let input: corrections::CorrectTransferInput =
                serde_json::from_value(args["input"].clone())
                    .map_err(|e| AppError::Validation(e.to_string()))?;
            json!(db.with_conn(|c| corrections::correct_transfer(c, input))?)
        }
        "correct_owner_entry" => {
            let input: corrections::CorrectOwnerEntryInput =
                serde_json::from_value(args["input"].clone())
                    .map_err(|e| AppError::Validation(e.to_string()))?;
            json!(db.with_conn(|c| corrections::correct_owner_entry(c, input))?)
        }
        "get_lock_status" => {
            json!({ "enabled": false, "available": false, "hasDeviceCredential": false, "locked": false })
        }
        "authenticate_biometric" => {
            json!({ "authenticated": false, "errorMessage": "Desktop preview" })
        }
        "authenticate_device_credential" => {
            json!({ "authenticated": false, "errorMessage": "Desktop preview" })
        }
        "set_lock_enabled" => {
            json!({ "enabled": false, "available": false, "hasDeviceCredential": false, "locked": false })
        }
        "open_releases_page" => {
            json!({ "opened": false, "url": "https://github.com/rj-cc/ate-anne/releases" })
        }
        "share_receipt_text" => json!({ "shared": false, "fallback": "clipboard" }),
        "get_cash_bank_overview" => {
            let business_id = args["businessId"].as_i64().unwrap();
            let account_id = args["accountId"].as_i64();
            json!(db.with_conn(|c| finance::get_cash_bank_overview(c, business_id, account_id))?)
        }
        "create_account" => {
            let input: finance::CreateAccountInput = serde_json::from_value(args["input"].clone())
                .map_err(|e| AppError::Validation(e.to_string()))?;
            json!(db.with_conn(|c| finance::create_account(c, input))?)
        }
        "adjust_balance" => {
            let input: finance::AdjustBalanceInput = serde_json::from_value(args["input"].clone())
                .map_err(|e| AppError::Validation(e.to_string()))?;
            json!(db.with_conn(|c| finance::adjust_balance(c, input))?)
        }
        "record_stock_in" => {
            let input: finance::RecordStockInInput = serde_json::from_value(args["input"].clone())
                .map_err(|e| AppError::Validation(e.to_string()))?;
            json!(db.with_conn(|c| finance::record_stock_in(c, input))?)
        }
        "get_stock_in_detail" => {
            let business_id = args["businessId"].as_i64().unwrap();
            let stock_in_id = args["stockInId"].as_i64().unwrap();
            json!(db.with_conn(|c| finance::get_stock_in_detail(c, business_id, stock_in_id))?)
        }
        "void_stock_in" => {
            let business_id = args["businessId"].as_i64().unwrap();
            let stock_in_id = args["stockInId"].as_i64().unwrap();
            let reason = args["reason"].as_str().unwrap_or("").to_string();
            json!(db.with_conn(|c| finance::void_stock_in(c, business_id, stock_in_id, &reason))?)
        }
        "get_expenses" => {
            let business_id = args["businessId"].as_i64().unwrap();
            json!(
                db.with_conn(|c| ate_anne_lib::storage::finance::list_expenses(
                    c,
                    business_id,
                    100
                ))?
            )
        }
        "record_expense" => {
            let input: finance::RecordExpenseInput = serde_json::from_value(args["input"].clone())
                .map_err(|e| AppError::Validation(e.to_string()))?;
            json!(db.with_conn(|c| finance::record_expense(c, input))?)
        }
        "void_expense" => {
            let business_id = args["businessId"].as_i64().unwrap();
            let expense_id = args["expenseId"].as_i64().unwrap();
            db.with_conn(|c| finance::void_expense(c, business_id, expense_id))?;
            json!(null)
        }
        "get_owner_money" => {
            let business_id = args["businessId"].as_i64().unwrap();
            json!(db.with_conn(|c| finance::get_owner_money_overview(c, business_id))?)
        }
        "record_owner_entry" => {
            let input: finance::RecordOwnerEntryInput =
                serde_json::from_value(args["input"].clone())
                    .map_err(|e| AppError::Validation(e.to_string()))?;
            json!(db.with_conn(|c| finance::record_owner_entry(c, input))?)
        }
        "void_owner_entry" => {
            let business_id = args["businessId"].as_i64().unwrap();
            let entry_id = args["entryId"].as_i64().unwrap();
            db.with_conn(|c| finance::void_owner_entry(c, business_id, entry_id))?;
            json!(null)
        }
        "record_transfer" => {
            let input: finance::RecordTransferInput = serde_json::from_value(args["input"].clone())
                .map_err(|e| AppError::Validation(e.to_string()))?;
            json!(db.with_conn(|c| finance::record_transfer(c, input))?)
        }
        "void_transfer" => {
            let business_id = args["businessId"].as_i64().unwrap();
            let transfer_id = args["transferId"].as_i64().unwrap();
            db.with_conn(|c| finance::void_transfer(c, business_id, transfer_id))?;
            json!(null)
        }
        "get_dashboard_summary" => {
            let business_id = args["businessId"].as_i64().unwrap();
            json!(db.with_conn(|c| reports::get_dashboard_summary(c, business_id, None))?)
        }
        "get_report_summary" => {
            let input = &args["input"];
            let business_id = input["businessId"].as_i64().unwrap();
            let from_date = input["fromDate"].as_str().unwrap().to_string();
            let to_date = input["toDate"].as_str().unwrap().to_string();
            json!(db.with_conn(|c| reports::get_report_summary(
                c,
                business_id,
                &from_date,
                &to_date
            ))?)
        }
        "export_business_csv" => {
            let input = &args["input"];
            let business_id = input["businessId"].as_i64().unwrap();
            let dataset = input["dataset"].as_str().unwrap().to_string();
            let from_date = input["fromDate"].as_str().map(|s| s.to_string());
            let to_date = input["toDate"].as_str().map(|s| s.to_string());
            let data_dir = db.data_dir();
            let res = db.with_conn(|c| {
                reports::export_business_csv(
                    c,
                    &data_dir,
                    business_id,
                    &dataset,
                    from_date.as_deref(),
                    to_date.as_deref(),
                )
            })?;
            json!({
                "cancelled": false,
                "fileName": res.file_name,
                "filePath": res.file_path,
                "rowCount": res.row_count,
                "csvText": res.csv_text,
                "savedExternally": false,
                "verified": true
            })
        }
        "create_backup" => json!(backup::create_backup(db)?),
        "save_backup_via_saf" => {
            let entry = backup::create_backup(db)?;
            json!({
                "cancelled": false,
                "displayName": entry.file_name.clone(),
                "entry": entry,
                "verified": true,
                "savedExternally": false
            })
        }
        "list_backups" => json!(backup::list_backups(db)?),
        "get_backup_status" => json!(backup::get_backup_status(db)?),
        "run_integrity_check" => json!(db.with_conn(|c| backup::run_integrity_check(c))?),
        "restore_backup" => {
            let source_path = args["sourcePath"].as_str().unwrap_or("");
            json!(backup::restore_backup(db, &PathBuf::from(source_path))?)
        }
        "share_backup_file" => {
            let p = args["filePath"].as_str().unwrap_or("");
            json!({ "shared": false, "fallback": p })
        }
        other => return Err(AppError::Validation(format!("Unknown command: {other}"))),
    };
    Ok(v)
}

fn main() {
    let port = std::env::var("E2E_BRIDGE_PORT").unwrap_or_else(|_| "14321".to_string());
    let data_dir = std::env::var("ATE_ANNE_DATA_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|_| std::env::temp_dir().join("ate-anne-e2e"));
    let db_path = data_dir.join("ate_anne.sqlite");
    let db = Database::open_file(&db_path).expect("open e2e db");

    let listener = TcpListener::bind(format!("127.0.0.1:{port}")).expect("bind e2e bridge");
    println!("E2E_BRIDGE_READY http://127.0.0.1:{port}");
    let _ = std::io::stdout().flush();

    for stream in listener.incoming().flatten() {
        let mut reader = BufReader::new(stream.try_clone().unwrap());
        let mut request_line = String::new();
        if reader.read_line(&mut request_line).is_err() {
            continue;
        }
        let mut content_length = 0usize;
        loop {
            let mut header = String::new();
            if reader.read_line(&mut header).is_err() || header.trim().is_empty() {
                break;
            }
            if let Some(val) = header.to_ascii_lowercase().strip_prefix("content-length:") {
                content_length = val.trim().parse().unwrap_or(0);
            }
        }

        let mut stream = stream;
        if request_line.starts_with("OPTIONS ") {
            let resp = "HTTP/1.1 204 No Content
Access-Control-Allow-Origin: *
Access-Control-Allow-Methods: POST, OPTIONS
Access-Control-Allow-Headers: Content-Type
Content-Length: 0

";
            let _ = stream.write_all(resp.as_bytes());
            continue;
        }

        let mut body = vec![0u8; content_length];
        let _ = reader.read_exact(&mut body);
        let parsed: Value = serde_json::from_slice(&body).unwrap_or(Value::Null);
        let cmd = parsed["cmd"].as_str().unwrap_or("");
        let args = parsed["args"].clone();

        let (status, payload) = match dispatch(&db, cmd, args) {
            Ok(val) => ("200 OK", json!({ "ok": true, "data": val }).to_string()),
            Err(err) => (
                "400 Bad Request",
                json!({ "ok": false, "error": serde_json::to_string(&err).unwrap_or_else(|_| err.to_string()) }).to_string(),
            ),
        };
        let resp = format!(
            "HTTP/1.1 {status}
Content-Type: application/json
Access-Control-Allow-Origin: *
Content-Length: {}

{payload}",
            payload.len()
        );
        let _ = stream.write_all(resp.as_bytes());
    }
}
