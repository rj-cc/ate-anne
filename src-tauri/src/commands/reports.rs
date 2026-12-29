use crate::backup::sha256_file;
use crate::error::{AppError, AppResult};
use crate::mobile_bridge;
use crate::services::reports::{self, CsvExportResult};
use crate::storage::connection::Database;
use crate::storage::reports::{DashboardSummary, ReportSummary};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tauri::{AppHandle, State};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportRangeInput {
    pub business_id: i64,
    pub from_date: String,
    pub to_date: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportCsvInput {
    pub business_id: i64,
    pub dataset: String,
    pub from_date: Option<String>,
    pub to_date: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CsvSafExportResult {
    pub cancelled: bool,
    pub file_name: String,
    pub file_path: String,
    pub row_count: usize,
    pub csv_text: String,
    pub saved_externally: bool,
    pub verified: bool,
}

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
pub async fn get_dashboard_summary(
    db: State<'_, Database>,
    business_id: i64,
) -> AppResult<DashboardSummary> {
    run_db(db, move |conn| {
        reports::get_dashboard_summary(conn, business_id, None)
    })
    .await
}

#[tauri::command]
pub async fn get_report_summary(
    db: State<'_, Database>,
    input: ReportRangeInput,
) -> AppResult<ReportSummary> {
    run_db(db, move |conn| {
        reports::get_report_summary(conn, input.business_id, &input.from_date, &input.to_date)
    })
    .await
}

#[tauri::command]
pub async fn export_business_csv(
    app: AppHandle,
    db: State<'_, Database>,
    input: ExportCsvInput,
) -> AppResult<CsvSafExportResult> {
    let data_dir = db.data_dir();
    let exported: CsvExportResult = run_db(db, move |conn| {
        reports::export_business_csv(
            conn,
            &data_dir,
            input.business_id,
            &input.dataset,
            input.from_date.as_deref(),
            input.to_date.as_deref(),
        )
    })
    .await?;

    if !mobile_bridge::is_android() {
        return Ok(CsvSafExportResult {
            cancelled: false,
            file_name: exported.file_name,
            file_path: exported.file_path,
            row_count: exported.row_count,
            csv_text: exported.csv_text,
            saved_externally: false,
            verified: true,
        });
    }

    let src_path = exported.file_path.clone();
    let suggested = exported.file_name.clone();
    let sha = sha256_file(&PathBuf::from(&src_path))?;
    let app_clone = app.clone();

    let saf_res = tauri::async_runtime::spawn_blocking(move || {
        mobile_bridge::save_file_via_saf(&app_clone, &src_path, &suggested, "text/csv", &sha)
    })
    .await
    .map_err(|e| AppError::Internal(format!("Background task failed: {e}")))??;

    if saf_res.cancelled {
        return Ok(CsvSafExportResult {
            cancelled: true,
            file_name: exported.file_name,
            file_path: exported.file_path,
            row_count: exported.row_count,
            csv_text: exported.csv_text,
            saved_externally: false,
            verified: false,
        });
    }

    Ok(CsvSafExportResult {
        cancelled: false,
        file_name: saf_res.display_name.unwrap_or(exported.file_name),
        file_path: saf_res.uri.unwrap_or(exported.file_path),
        row_count: exported.row_count,
        csv_text: exported.csv_text,
        saved_externally: true,
        verified: saf_res.verified.unwrap_or(true),
    })
}
