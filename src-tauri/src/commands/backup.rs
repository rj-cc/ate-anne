use crate::backup::{self, BackupEntry, BackupStatus, IntegrityReport, RestoreResult};
use crate::error::{AppError, AppResult};
use crate::mobile_bridge::{self, ShareResult};
use crate::storage::connection::Database;
use serde::Serialize;
use std::fs;
use std::path::PathBuf;
use tauri::{AppHandle, State};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveBackupResult {
    pub cancelled: bool,
    pub entry: Option<BackupEntry>,
    pub display_name: Option<String>,
    pub verified: bool,
    pub saved_externally: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PickedBackupResult {
    pub cancelled: bool,
    pub staged_path: Option<String>,
    pub display_name: Option<String>,
    pub size_bytes: Option<i64>,
    pub businesses_count: Option<i64>,
    pub content_verified: bool,
}

#[tauri::command]
pub async fn create_backup(db: State<'_, Database>) -> AppResult<BackupEntry> {
    let db = db.inner().clone();
    tauri::async_runtime::spawn_blocking(move || backup::create_backup(&db))
        .await
        .map_err(|e| AppError::Internal(format!("Background task failed: {e}")))?
}

#[tauri::command]
pub async fn save_backup_via_saf(
    app: AppHandle,
    db: State<'_, Database>,
) -> AppResult<SaveBackupResult> {
    let db_clone = db.inner().clone();
    let entry = tauri::async_runtime::spawn_blocking(move || backup::create_backup(&db_clone))
        .await
        .map_err(|e| AppError::Internal(format!("Background task failed: {e}")))??;

    if !mobile_bridge::is_android() {
        return Ok(SaveBackupResult {
            cancelled: false,
            display_name: Some(entry.file_name.clone()),
            entry: Some(entry),
            verified: true,
            saved_externally: false,
        });
    }

    let src_path = entry.file_path.clone();
    let suggested = entry.file_name.clone();
    let expected_sha = entry.sha256.clone();
    let app_clone = app.clone();

    let saf_res = tauri::async_runtime::spawn_blocking(move || {
        mobile_bridge::save_file_via_saf(
            &app_clone,
            &src_path,
            &suggested,
            "application/octet-stream",
            &expected_sha,
        )
    })
    .await
    .map_err(|e| AppError::Internal(format!("Background task failed: {e}")))??;

    if saf_res.cancelled {
        return Ok(SaveBackupResult {
            cancelled: true,
            entry: Some(entry),
            display_name: None,
            verified: false,
            saved_externally: false,
        });
    }

    let display_name = saf_res
        .display_name
        .unwrap_or_else(|| entry.file_name.clone());
    let size_bytes = saf_res.size_bytes.unwrap_or(entry.size_bytes);
    let verified_sha = saf_res.sha256.unwrap_or_else(|| entry.sha256.clone());

    if let Some(entry_id) = entry.id {
        let db_update = db.inner().clone();
        let dn = display_name.clone();
        let vs = verified_sha.clone();
        let _ = tauri::async_runtime::spawn_blocking(move || {
            backup::mark_backup_saved_externally(&db_update, entry_id, &dn, size_bytes, &vs)
        })
        .await;
    }

    let mut updated_entry = entry;
    updated_entry.destination = "external".to_string();
    Ok(SaveBackupResult {
        cancelled: false,
        entry: Some(updated_entry),
        display_name: Some(display_name),
        verified: saf_res.verified.unwrap_or(true),
        saved_externally: true,
    })
}

#[tauri::command]
pub async fn pick_backup_file(app: AppHandle) -> AppResult<PickedBackupResult> {
    let app_clone = app.clone();
    let picked = tauri::async_runtime::spawn_blocking(move || {
        mobile_bridge::pick_file_via_saf(&app_clone, "*/*")
    })
    .await
    .map_err(|e| AppError::Internal(format!("Background task failed: {e}")))??;

    if picked.cancelled {
        return Ok(PickedBackupResult {
            cancelled: true,
            staged_path: None,
            display_name: None,
            size_bytes: None,
            businesses_count: None,
            content_verified: false,
        });
    }

    let local_path = picked
        .local_path
        .ok_or_else(|| AppError::Internal("Picker returned no file path.".into()))?;
    let path_for_val = PathBuf::from(&local_path);

    let val_res = tauri::async_runtime::spawn_blocking(move || {
        backup::validate_backup_file_info(&path_for_val)
    })
    .await
    .map_err(|e| AppError::Internal(format!("Background task failed: {e}")))?;

    match val_res {
        Ok(info) => Ok(PickedBackupResult {
            cancelled: false,
            staged_path: Some(local_path),
            display_name: picked.display_name,
            size_bytes: picked.size_bytes,
            businesses_count: Some(info.businesses_count),
            content_verified: info.content_verified,
        }),
        Err(err) => {
            let _ = fs::remove_file(&local_path);
            Err(err)
        }
    }
}

#[tauri::command]
pub async fn cancel_staged_backup(staged_path: String) -> AppResult<()> {
    let trimmed = staged_path.trim().to_string();
    if trimmed.is_empty() {
        return Ok(());
    }
    // Only remove temp files inside saf-import cache directory
    if trimmed.contains("saf-import") {
        let _ = fs::remove_file(&trimmed);
    }
    Ok(())
}

#[tauri::command]
pub async fn list_backups(db: State<'_, Database>) -> AppResult<Vec<BackupEntry>> {
    let db = db.inner().clone();
    tauri::async_runtime::spawn_blocking(move || backup::list_backups(&db))
        .await
        .map_err(|e| AppError::Internal(format!("Background task failed: {e}")))?
}

#[tauri::command]
pub async fn get_backup_status(db: State<'_, Database>) -> AppResult<BackupStatus> {
    let db = db.inner().clone();
    tauri::async_runtime::spawn_blocking(move || backup::get_backup_status(&db))
        .await
        .map_err(|e| AppError::Internal(format!("Background task failed: {e}")))?
}

#[tauri::command]
pub async fn run_integrity_check(db: State<'_, Database>) -> AppResult<IntegrityReport> {
    let db = db.inner().clone();
    tauri::async_runtime::spawn_blocking(move || db.with_conn(|c| backup::run_integrity_check(c)))
        .await
        .map_err(|e| AppError::Internal(format!("Background task failed: {e}")))?
}

#[tauri::command]
pub async fn restore_backup(
    db: State<'_, Database>,
    source_path: String,
) -> AppResult<RestoreResult> {
    let db = db.inner().clone();
    let trimmed = source_path.trim().to_string();
    if trimmed.is_empty() {
        return Err(AppError::Validation("Backup file is required.".into()));
    }
    let path_buf = PathBuf::from(&trimmed);
    let cleanup_staged = trimmed.contains("saf-import");
    let res = tauri::async_runtime::spawn_blocking(move || backup::restore_backup(&db, &path_buf))
        .await
        .map_err(|e| AppError::Internal(format!("Background task failed: {e}")))?;
    if cleanup_staged {
        let _ = fs::remove_file(&trimmed);
    }
    res
}

#[tauri::command]
pub async fn share_backup_file(app: AppHandle, file_path: String) -> AppResult<ShareResult> {
    let trimmed = file_path.trim().to_string();
    if trimmed.is_empty() {
        return Err(AppError::Validation("Backup file path is required.".into()));
    }
    let app_clone = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        mobile_bridge::share_file(
            &app_clone,
            &trimmed,
            "application/octet-stream",
            "Share Ate Anne backup",
        )
    })
    .await
    .map_err(|e| AppError::Internal(format!("Background task failed: {e}")))?
}
