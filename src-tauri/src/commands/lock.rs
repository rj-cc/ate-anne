use crate::error::{AppError, AppResult};
use crate::mobile_bridge::{self, AppLockStatus, AuthResult};
use tauri::AppHandle;

#[tauri::command]
pub async fn get_lock_status(app: AppHandle) -> AppResult<AppLockStatus> {
    tauri::async_runtime::spawn_blocking(move || mobile_bridge::get_lock_status(&app))
        .await
        .map_err(|e| AppError::Internal(format!("Background task failed: {e}")))?
}

#[tauri::command]
pub async fn authenticate_biometric(app: AppHandle) -> AppResult<AuthResult> {
    tauri::async_runtime::spawn_blocking(move || mobile_bridge::authenticate_biometric(&app))
        .await
        .map_err(|e| AppError::Internal(format!("Background task failed: {e}")))?
}

#[tauri::command]
pub async fn authenticate_device_credential(app: AppHandle) -> AppResult<AuthResult> {
    tauri::async_runtime::spawn_blocking(move || {
        mobile_bridge::authenticate_device_credential(&app)
    })
    .await
    .map_err(|e| AppError::Internal(format!("Background task failed: {e}")))?
}

#[tauri::command]
pub async fn set_lock_enabled(app: AppHandle, enabled: bool) -> AppResult<AppLockStatus> {
    tauri::async_runtime::spawn_blocking(move || mobile_bridge::set_lock_enabled(&app, enabled))
        .await
        .map_err(|e| AppError::Internal(format!("Background task failed: {e}")))?
}
