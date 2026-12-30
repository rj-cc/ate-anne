use crate::error::{AppError, AppResult};
use serde::{Deserialize, Serialize};
use tauri::plugin::{Builder as PluginBuilder, TauriPlugin};
use tauri::Runtime;

#[cfg(target_os = "android")]
use tauri::{plugin::PluginHandle, Manager};

#[cfg(target_os = "android")]
pub struct AndroidStorageHandle<R: Runtime>(pub PluginHandle<R>);

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SafSaveResult {
    pub cancelled: bool,
    pub uri: Option<String>,
    pub display_name: Option<String>,
    pub size_bytes: Option<i64>,
    pub sha256: Option<String>,
    pub verified: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SafPickResult {
    pub cancelled: bool,
    pub local_path: Option<String>,
    pub display_name: Option<String>,
    pub size_bytes: Option<i64>,
    pub sha256: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShareResult {
    pub shared: bool,
    pub fallback: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)]
struct SaveFileToSafArgs<'a> {
    source_path: &'a str,
    suggested_name: &'a str,
    mime_type: &'a str,
    expected_sha256: &'a str,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)]
struct PickFileFromSafArgs<'a> {
    mime_type: &'a str,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)]
struct ShareTextArgs<'a> {
    title: &'a str,
    text: &'a str,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)]
struct ShareFileArgs<'a> {
    file_path: &'a str,
    mime_type: &'a str,
    title: &'a str,
}

pub fn init_storage_plugin<R: Runtime>() -> TauriPlugin<R> {
    PluginBuilder::new("ate-anne-storage")
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            {
                let handle =
                    _api.register_android_plugin("com.rjcc.ateanne", "AteAnneStoragePlugin")?;
                _app.manage(AndroidStorageHandle(handle));
            }
            Ok(())
        })
        .build()
}

pub fn is_android() -> bool {
    cfg!(target_os = "android")
}

#[cfg(target_os = "android")]
pub fn save_file_via_saf<R: Runtime>(
    app: &tauri::AppHandle<R>,
    source_path: &str,
    suggested_name: &str,
    mime_type: &str,
    expected_sha256: &str,
) -> AppResult<SafSaveResult> {
    let state = app
        .try_state::<AndroidStorageHandle<R>>()
        .ok_or_else(|| AppError::Internal("Android storage bridge is not initialized.".into()))?;
    state
        .0
        .run_mobile_plugin(
            "saveFileToSaf",
            SaveFileToSafArgs {
                source_path,
                suggested_name,
                mime_type,
                expected_sha256,
            },
        )
        .map_err(|e| AppError::Internal(format!("Could not save file: {e}")))
}

#[cfg(not(target_os = "android"))]
pub fn save_file_via_saf<R: Runtime>(
    _app: &tauri::AppHandle<R>,
    source_path: &str,
    suggested_name: &str,
    _mime_type: &str,
    expected_sha256: &str,
) -> AppResult<SafSaveResult> {
    let size = std::fs::metadata(source_path)
        .map(|m| m.len() as i64)
        .unwrap_or(0);
    Ok(SafSaveResult {
        cancelled: false,
        uri: Some(source_path.to_string()),
        display_name: Some(suggested_name.to_string()),
        size_bytes: Some(size),
        sha256: Some(expected_sha256.to_string()),
        verified: Some(true),
    })
}

#[cfg(target_os = "android")]
pub fn pick_file_via_saf<R: Runtime>(
    app: &tauri::AppHandle<R>,
    mime_type: &str,
) -> AppResult<SafPickResult> {
    let state = app
        .try_state::<AndroidStorageHandle<R>>()
        .ok_or_else(|| AppError::Internal("Android storage bridge is not initialized.".into()))?;
    state
        .0
        .run_mobile_plugin("pickFileFromSaf", PickFileFromSafArgs { mime_type })
        .map_err(|e| AppError::Internal(format!("Could not open file picker: {e}")))
}

#[cfg(not(target_os = "android"))]
pub fn pick_file_via_saf<R: Runtime>(
    _app: &tauri::AppHandle<R>,
    _mime_type: &str,
) -> AppResult<SafPickResult> {
    Err(AppError::Validation(
        "Use a saved backup below on desktop preview, or open on Android to pick a file from your device."
            .into(),
    ))
}

#[cfg(target_os = "android")]
pub fn share_text<R: Runtime>(
    app: &tauri::AppHandle<R>,
    title: &str,
    text: &str,
) -> AppResult<ShareResult> {
    let state = app
        .try_state::<AndroidStorageHandle<R>>()
        .ok_or_else(|| AppError::Internal("Android storage bridge is not initialized.".into()))?;
    let res: serde_json::Value = state
        .0
        .run_mobile_plugin("shareText", ShareTextArgs { title, text })
        .map_err(|e| AppError::Internal(format!("Could not open share sheet: {e}")))?;
    Ok(ShareResult {
        shared: res.get("shared").and_then(|v| v.as_bool()).unwrap_or(true),
        fallback: None,
    })
}

#[cfg(not(target_os = "android"))]
pub fn share_text<R: Runtime>(
    _app: &tauri::AppHandle<R>,
    _title: &str,
    _text: &str,
) -> AppResult<ShareResult> {
    Ok(ShareResult {
        shared: false,
        fallback: Some("clipboard".to_string()),
    })
}

#[cfg(target_os = "android")]
pub fn share_file<R: Runtime>(
    app: &tauri::AppHandle<R>,
    file_path: &str,
    mime_type: &str,
    title: &str,
) -> AppResult<ShareResult> {
    let state = app
        .try_state::<AndroidStorageHandle<R>>()
        .ok_or_else(|| AppError::Internal("Android storage bridge is not initialized.".into()))?;
    let res: serde_json::Value = state
        .0
        .run_mobile_plugin(
            "shareFile",
            ShareFileArgs {
                file_path,
                mime_type,
                title,
            },
        )
        .map_err(|e| AppError::Internal(format!("Could not share file: {e}")))?;
    Ok(ShareResult {
        shared: res.get("shared").and_then(|v| v.as_bool()).unwrap_or(true),
        fallback: None,
    })
}

#[cfg(not(target_os = "android"))]
pub fn share_file<R: Runtime>(
    _app: &tauri::AppHandle<R>,
    file_path: &str,
    _mime_type: &str,
    _title: &str,
) -> AppResult<ShareResult> {
    if !std::path::Path::new(file_path).exists() {
        return Err(AppError::NotFound("Backup file was not found.".into()));
    }
    Ok(ShareResult {
        shared: false,
        fallback: Some(file_path.to_string()),
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenReleasesResult {
    /// True when the releases page was handed to a browser.
    pub opened: bool,
    /// The fixed releases URL, so the screen can show it when no browser opened it.
    pub url: String,
}

pub const RELEASES_URL: &str = "https://github.com/rj-cc/ate-anne/releases";

#[cfg(target_os = "android")]
pub fn open_releases_page<R: Runtime>(app: &tauri::AppHandle<R>) -> AppResult<OpenReleasesResult> {
    let state = app
        .try_state::<AndroidStorageHandle<R>>()
        .ok_or_else(|| AppError::Internal("Android storage bridge is not initialized.".into()))?;
    let res: serde_json::Value = state
        .0
        .run_mobile_plugin("openReleasesPage", ())
        .map_err(|e| AppError::Internal(format!("Could not open the releases page: {e}")))?;
    Ok(OpenReleasesResult {
        opened: res.get("opened").and_then(|v| v.as_bool()).unwrap_or(false),
        url: RELEASES_URL.to_string(),
    })
}

#[cfg(not(target_os = "android"))]
pub fn open_releases_page<R: Runtime>(_app: &tauri::AppHandle<R>) -> AppResult<OpenReleasesResult> {
    Ok(OpenReleasesResult {
        opened: false,
        url: RELEASES_URL.to_string(),
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppLockStatus {
    pub enabled: bool,
    pub available: bool,
    pub has_device_credential: bool,
    pub locked: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthResult {
    pub authenticated: bool,
    pub error_message: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)]
struct SetLockEnabledArgs {
    enabled: bool,
}

#[cfg(target_os = "android")]
pub fn get_lock_status<R: Runtime>(app: &tauri::AppHandle<R>) -> AppResult<AppLockStatus> {
    let Some(state) = app.try_state::<AndroidStorageHandle<R>>() else {
        return Ok(AppLockStatus {
            enabled: false,
            available: false,
            has_device_credential: false,
            locked: false,
        });
    };
    match state
        .0
        .run_mobile_plugin::<AppLockStatus>("getLockStatus", ())
    {
        Ok(s) => Ok(s),
        Err(_) => Ok(AppLockStatus {
            enabled: false,
            available: false,
            has_device_credential: false,
            locked: false,
        }),
    }
}

#[cfg(not(target_os = "android"))]
pub fn get_lock_status<R: Runtime>(_app: &tauri::AppHandle<R>) -> AppResult<AppLockStatus> {
    Ok(AppLockStatus {
        enabled: false,
        available: false,
        has_device_credential: false,
        locked: false,
    })
}

#[cfg(target_os = "android")]
pub fn authenticate_biometric<R: Runtime>(app: &tauri::AppHandle<R>) -> AppResult<AuthResult> {
    let state = app
        .try_state::<AndroidStorageHandle<R>>()
        .ok_or_else(|| AppError::Internal("Android bridge is not initialized.".into()))?;
    state
        .0
        .run_mobile_plugin("authenticateBiometric", ())
        .map_err(|e| AppError::Internal(format!("Could not verify fingerprint: {e}")))
}

#[cfg(not(target_os = "android"))]
pub fn authenticate_biometric<R: Runtime>(_app: &tauri::AppHandle<R>) -> AppResult<AuthResult> {
    Ok(AuthResult {
        authenticated: false,
        error_message: Some("Fingerprint lock is only available on Android.".into()),
    })
}

#[cfg(target_os = "android")]
pub fn authenticate_device_credential<R: Runtime>(
    app: &tauri::AppHandle<R>,
) -> AppResult<AuthResult> {
    let state = app
        .try_state::<AndroidStorageHandle<R>>()
        .ok_or_else(|| AppError::Internal("Android bridge is not initialized.".into()))?;
    state
        .0
        .run_mobile_plugin("authenticateDeviceCredential", ())
        .map_err(|e| AppError::Internal(format!("Could not verify screen lock: {e}")))
}

#[cfg(not(target_os = "android"))]
pub fn authenticate_device_credential<R: Runtime>(
    _app: &tauri::AppHandle<R>,
) -> AppResult<AuthResult> {
    Ok(AuthResult {
        authenticated: false,
        error_message: Some("Screen lock is only available on Android.".into()),
    })
}

#[cfg(target_os = "android")]
pub fn set_lock_enabled<R: Runtime>(
    app: &tauri::AppHandle<R>,
    enabled: bool,
) -> AppResult<AppLockStatus> {
    let state = app
        .try_state::<AndroidStorageHandle<R>>()
        .ok_or_else(|| AppError::Internal("Android bridge is not initialized.".into()))?;
    state
        .0
        .run_mobile_plugin("setLockEnabled", SetLockEnabledArgs { enabled })
        .map_err(|e| AppError::Internal(format!("Could not update lock setting: {e}")))
}

#[cfg(not(target_os = "android"))]
pub fn set_lock_enabled<R: Runtime>(
    _app: &tauri::AppHandle<R>,
    _enabled: bool,
) -> AppResult<AppLockStatus> {
    Ok(AppLockStatus {
        enabled: false,
        available: false,
        has_device_credential: false,
        locked: false,
    })
}
