use crate::error::{AppError, AppResult};
use crate::storage::connection::Database;
use chrono::{DateTime, Local, Utc};
use rusqlite::{params, types::ValueRef, Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Path, PathBuf};

pub const CURRENT_SCHEMA_VERSION: i64 = 4;
pub const BACKUP_REMINDER_DAYS: i64 = 7;

const SQLITE_MAGIC: &[u8; 16] = b"SQLite format 3\0";

const DATA_TABLES_V1: &[&str] = &[
    "businesses",
    "business_settings",
    "accounts",
    "products",
    "sales",
    "sale_items",
    "sale_payments",
    "stock_ins",
    "stock_in_lines",
    "stock_movements",
    "expenses",
    "owner_entries",
    "transfers",
    "money_entries",
];

const DATA_TABLES_V2: &[&str] = &[
    "businesses",
    "business_settings",
    "accounts",
    "products",
    "sales",
    "sale_items",
    "sale_payments",
    "stock_ins",
    "stock_in_lines",
    "credit_payments",
    "stock_movements",
    "expenses",
    "owner_entries",
    "transfers",
    "money_entries",
];

const DATA_TABLES: &[&str] = &[
    "businesses",
    "business_settings",
    "accounts",
    "products",
    "sales",
    "sale_items",
    "sale_payments",
    "stock_ins",
    "stock_in_lines",
    "credit_payments",
    "corrections",
    "stock_movements",
    "expenses",
    "owner_entries",
    "transfers",
    "money_entries",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupEntry {
    pub id: Option<i64>,
    pub created_at: String,
    pub file_name: String,
    pub file_path: String,
    pub size_bytes: i64,
    pub sha256: String,
    pub exists_on_disk: bool,
    pub destination: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupStatus {
    pub last_backup_at: Option<String>,
    pub days_since_last_backup: Option<i64>,
    pub reminder_due: bool,
    pub backups: Vec<BackupEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IntegrityReport {
    pub ok: bool,
    pub sqlite_integrity: String,
    pub foreign_key_errors: usize,
    pub account_mismatches: Vec<String>,
    pub product_mismatches: Vec<String>,
    pub negative_stock_products: Vec<String>,
    pub summary: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreResult {
    pub restored_from: String,
    pub safety_backup_path: String,
    pub businesses_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ValidatedBackupInfo {
    pub businesses_count: i64,
    pub schema_version: i64,
    pub app_version: Option<String>,
    pub backup_created_at: Option<String>,
    pub content_verified: bool,
}

fn digest_to_hex(digest: impl AsRef<[u8]>) -> String {
    let bytes = digest.as_ref();
    let mut hex = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        use std::fmt::Write;
        let _ = write!(&mut hex, "{b:02x}");
    }
    hex
}

pub fn sha256_file(path: &Path) -> AppResult<String> {
    let bytes = fs::read(path)?;
    let mut hasher = Sha256::new();
    hasher.update(&bytes);
    Ok(digest_to_hex(hasher.finalize()))
}

/// Deterministic content digest over all business data tables.
/// Embedded inside the standalone .sqlite backup file so tampering is detected
/// even when the backup file travels alone without a separate checksum file.
pub fn compute_logical_content_digest(conn: &Connection) -> AppResult<String> {
    let uv: i64 = conn
        .query_row("PRAGMA user_version;", [], |row| row.get(0))
        .unwrap_or(CURRENT_SCHEMA_VERSION);
    let tables = match uv {
        1 => DATA_TABLES_V1,
        2 => DATA_TABLES_V2,
        _ => DATA_TABLES,
    };
    let mut hasher = Sha256::new();
    for table in tables {
        hasher.update(b"TABLE:");
        hasher.update(table.as_bytes());
        hasher.update(b"\n");

        let exists: i64 = conn.query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = ?1",
            params![table],
            |row| row.get(0),
        )?;
        if exists == 0 {
            continue;
        }

        let sql = format!("SELECT * FROM {table} ORDER BY rowid ASC");
        let mut stmt = conn.prepare(&sql)?;
        let col_count = stmt.column_count();
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            for i in 0..col_count {
                match row.get_ref(i)? {
                    ValueRef::Null => hasher.update(b"N;"),
                    ValueRef::Integer(v) => {
                        hasher.update(b"I:");
                        hasher.update(v.to_le_bytes());
                        hasher.update(b";");
                    }
                    ValueRef::Real(v) => {
                        hasher.update(b"R:");
                        hasher.update(v.to_bits().to_le_bytes());
                        hasher.update(b";");
                    }
                    ValueRef::Text(bytes) => {
                        hasher.update(b"T:");
                        hasher.update((bytes.len() as u64).to_le_bytes());
                        hasher.update(b":");
                        hasher.update(bytes);
                        hasher.update(b";");
                    }
                    ValueRef::Blob(bytes) => {
                        hasher.update(b"B:");
                        hasher.update((bytes.len() as u64).to_le_bytes());
                        hasher.update(b":");
                        hasher.update(bytes);
                        hasher.update(b";");
                    }
                }
            }
            hasher.update(b"\n");
        }
    }
    Ok(digest_to_hex(hasher.finalize()))
}

pub fn run_integrity_check(conn: &Connection) -> AppResult<IntegrityReport> {
    let sqlite_integrity: String = conn
        .query_row("PRAGMA integrity_check;", [], |row| row.get(0))
        .unwrap_or_else(|e| format!("error: {e}"));

    let mut fk_stmt = conn.prepare("PRAGMA foreign_key_check;")?;
    let fk_rows = fk_stmt.query_map([], |_| Ok(()))?;
    let mut foreign_key_errors = 0usize;
    for r in fk_rows {
        r?;
        foreign_key_errors += 1;
    }

    let mut acc_stmt = conn.prepare(
        "SELECT a.id, b.name, a.name, a.balance_centavos,
                COALESCE((SELECT SUM(m.amount_centavos) FROM money_entries m
                          WHERE m.business_id = a.business_id AND m.account_id = a.id), 0)
         FROM accounts a
         JOIN businesses b ON b.id = a.business_id",
    )?;
    let mut account_mismatches = Vec::new();
    let acc_rows = acc_stmt.query_map([], |row| {
        Ok((
            row.get::<_, i64>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, String>(2)?,
            row.get::<_, i64>(3)?,
            row.get::<_, i64>(4)?,
        ))
    })?;
    for r in acc_rows {
        let (_id, biz, acc, stored, ledger) = r?;
        if stored != ledger {
            account_mismatches.push(format!("{biz} / {acc}: stored {stored} != ledger {ledger}"));
        }
    }

    let has_sell_mode: bool = conn
        .query_row(
            "SELECT COUNT(*) FROM pragma_table_info('products') WHERE name = 'sell_mode'",
            [],
            |r| r.get::<_, i64>(0),
        )
        .unwrap_or(0)
        > 0;
    let sell_mode_expr = if has_sell_mode {
        "p.sell_mode"
    } else {
        "'piece'"
    };
    let prod_sql = format!(
        "SELECT p.id, b.name, p.name, {sell_mode_expr}, p.stock_qty, p.stock_value_centavos,
                COALESCE((SELECT SUM(sm.qty_delta) FROM stock_movements sm
                          WHERE sm.business_id = p.business_id AND sm.product_id = p.id), 0),
                COALESCE((SELECT SUM(sm.value_delta_centavos) FROM stock_movements sm
                          WHERE sm.business_id = p.business_id AND sm.product_id = p.id), 0)
         FROM products p
         JOIN businesses b ON b.id = p.business_id"
    );
    let mut prod_stmt = conn.prepare(&prod_sql)?;
    let mut product_mismatches = Vec::new();
    let mut negative_stock_products = Vec::new();
    let prod_rows = prod_stmt.query_map([], |row| {
        Ok((
            row.get::<_, i64>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, String>(2)?,
            row.get::<_, String>(3)?,
            row.get::<_, i64>(4)?,
            row.get::<_, i64>(5)?,
            row.get::<_, i64>(6)?,
            row.get::<_, i64>(7)?,
        ))
    })?;
    for r in prod_rows {
        let (_id, biz, prod, sell_mode, qty, val, l_qty, l_val) = r?;
        if qty != l_qty || val != l_val {
            let unit_lbl = if sell_mode == "kilo" { "g" } else { "pcs" };
            product_mismatches.push(format!(
                "{biz} / {prod}: stored ({qty} {unit_lbl}, {val}) != ledger ({l_qty} {unit_lbl}, {l_val})"
            ));
        }
        if qty < 0 || val < 0 {
            negative_stock_products.push(format!("{biz} / {prod}: qty={qty}, value={val}"));
        }
    }

    let ok = sqlite_integrity == "ok"
        && foreign_key_errors == 0
        && account_mismatches.is_empty()
        && product_mismatches.is_empty()
        && negative_stock_products.is_empty();

    let summary = if ok {
        "All checks passed. Balances, stock counts, and records all match.".to_string()
    } else {
        format!(
            "Issues found: file check={}, linked record errors={}, balance mismatches={}, stock mismatches={}, negative stock={}.",
            sqlite_integrity,
            foreign_key_errors,
            account_mismatches.len(),
            product_mismatches.len(),
            negative_stock_products.len()
        )
    };

    Ok(IntegrityReport {
        ok,
        sqlite_integrity,
        foreign_key_errors,
        account_mismatches,
        product_mismatches,
        negative_stock_products,
        summary,
    })
}

fn vacuum_into(conn: &Connection, dest: &Path) -> AppResult<()> {
    if dest.exists() {
        fs::remove_file(dest)?;
    }
    let escaped = dest.to_string_lossy().replace('\'', "''");
    conn.execute_batch(&format!("VACUUM INTO '{escaped}';"))?;
    Ok(())
}

fn embed_backup_manifest(snapshot_path: &Path, created_at: &str) -> AppResult<()> {
    let conn = Connection::open(snapshot_path)?;
    conn.execute_batch("PRAGMA journal_mode = DELETE;")?;
    let content_digest = compute_logical_content_digest(&conn)?;
    let app_version = env!("CARGO_PKG_VERSION");
    let schema_ver = CURRENT_SCHEMA_VERSION.to_string();
    let pairs = [
        ("backup_app_version", app_version),
        ("backup_schema_version", schema_ver.as_str()),
        ("backup_created_at", created_at),
        ("backup_content_sha256", content_digest.as_str()),
    ];
    for (k, v) in pairs {
        conn.execute(
            "INSERT INTO app_settings (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![k, v],
        )?;
    }
    Ok(())
}

pub fn create_backup(db: &Database) -> AppResult<BackupEntry> {
    let backups_dir = db.data_dir().join("backups");
    fs::create_dir_all(&backups_dir)?;

    let ts = Local::now().format("%Y-%m-%d-%H%M%S");
    let file_name = format!("ate-anne-backup-{ts}.sqlite");
    let file_path = backups_dir.join(&file_name);
    let created_at = Utc::now().to_rfc3339();

    db.with_conn(|conn| vacuum_into(conn, &file_path))?;
    embed_backup_manifest(&file_path, &created_at)?;

    let meta = fs::metadata(&file_path)?;
    let size_bytes = meta.len() as i64;
    let sha256 = sha256_file(&file_path)?;

    let result_meta = format!("ok:{size_bytes}:{sha256}:local");
    let id = db.with_conn(|conn| {
        conn.execute(
            "INSERT INTO backup_log (created_at, kind, file_name, result)
             VALUES (?1, 'backup', ?2, ?3)",
            params![created_at, file_name, result_meta],
        )?;
        Ok(conn.last_insert_rowid())
    })?;

    Ok(BackupEntry {
        id: Some(id),
        created_at,
        file_name,
        file_path: file_path.to_string_lossy().to_string(),
        size_bytes,
        sha256,
        exists_on_disk: true,
        destination: "local".to_string(),
    })
}

pub fn mark_backup_saved_externally(
    db: &Database,
    entry_id: i64,
    display_name: &str,
    size_bytes: i64,
    sha256: &str,
) -> AppResult<()> {
    let result_meta = format!("ok:{size_bytes}:{sha256}:external");
    db.with_conn(|conn| {
        conn.execute(
            "UPDATE backup_log SET file_name = ?1, result = ?2 WHERE id = ?3",
            params![display_name, result_meta, entry_id],
        )?;
        Ok(())
    })
}

pub fn list_backups(db: &Database) -> AppResult<Vec<BackupEntry>> {
    let backups_dir = db.data_dir().join("backups");
    db.with_conn(|conn| {
        let mut stmt = conn.prepare(
            "SELECT id, created_at, file_name, result
             FROM backup_log
             WHERE kind = 'backup'
             ORDER BY id DESC
             LIMIT 30",
        )?;
        let rows = stmt.query_map([], |row| {
            let file_name: String = row.get(2)?;
            let result_str: String = row.get(3)?;
            let path = backups_dir.join(&file_name);
            let mut parts = result_str.split(':');
            let _status = parts.next();
            let size_bytes = parts
                .next()
                .and_then(|s| s.parse::<i64>().ok())
                .unwrap_or_else(|| fs::metadata(&path).map(|m| m.len() as i64).unwrap_or(0));
            let sha256 = parts.next().unwrap_or("").to_string();
            let destination = parts.next().unwrap_or("local").to_string();
            Ok(BackupEntry {
                id: Some(row.get(0)?),
                created_at: row.get(1)?,
                file_name,
                file_path: path.to_string_lossy().to_string(),
                size_bytes,
                sha256,
                exists_on_disk: path.exists(),
                destination,
            })
        })?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    })
}

pub fn get_backup_status(db: &Database) -> AppResult<BackupStatus> {
    let backups = list_backups(db)?;
    let last_backup_at = backups.first().map(|b| b.created_at.clone());
    let days_since_last_backup = last_backup_at
        .as_deref()
        .and_then(|ts| DateTime::parse_from_rfc3339(ts).ok())
        .map(|dt| (Utc::now() - dt.with_timezone(&Utc)).num_days().max(0));
    let reminder_due = match days_since_last_backup {
        None => true,
        Some(days) => days >= BACKUP_REMINDER_DAYS,
    };
    Ok(BackupStatus {
        last_backup_at,
        days_since_last_backup,
        reminder_due,
        backups,
    })
}

pub fn validate_backup_file_info(path: &Path) -> AppResult<ValidatedBackupInfo> {
    if !path.exists() || !path.is_file() {
        return Err(AppError::NotFound("Backup file was not found.".into()));
    }
    let header_bytes = fs::read(path)?;
    if header_bytes.len() < 16 || &header_bytes[..16] != SQLITE_MAGIC {
        return Err(AppError::Validation(
            "This file is not a valid Ate Anne backup file.".into(),
        ));
    }

    let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|_| AppError::Validation("This file could not be opened as a backup.".into()))?;

    let integrity: String = conn
        .query_row("PRAGMA integrity_check;", [], |row| row.get(0))
        .map_err(|_| {
            AppError::Validation("This backup file is damaged and cannot be used.".into())
        })?;
    if integrity != "ok" {
        return Err(AppError::Validation(format!(
            "This backup file is damaged: {integrity}"
        )));
    }

    let user_version: i64 = conn
        .query_row("PRAGMA user_version;", [], |row| row.get(0))
        .unwrap_or(0);
    if !(1..=CURRENT_SCHEMA_VERSION).contains(&user_version) {
        return Err(AppError::Validation(format!(
            "This backup is from a newer or unsupported version of Ate Anne (format {user_version})."
        )));
    }

    for required_table in [
        "businesses",
        "accounts",
        "money_entries",
        "stock_movements",
        "sales",
    ] {
        let found: i64 = conn.query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = ?1",
            params![required_table],
            |row| row.get(0),
        )?;
        if found != 1 {
            return Err(AppError::Validation(format!(
                "This file is not an Ate Anne backup (missing '{required_table}' records)."
            )));
        }
    }

    // Verify embedded standalone content checksum if present in app_settings
    let embedded_digest: Option<String> = conn
        .query_row(
            "SELECT value FROM app_settings WHERE key = 'backup_content_sha256'",
            [],
            |row| row.get(0),
        )
        .ok();
    let mut content_verified = false;
    if let Some(expected) = embedded_digest {
        let actual = compute_logical_content_digest(&conn)?;
        if actual != expected {
            return Err(AppError::Validation(
                "This backup file failed verification — its records were changed or damaged."
                    .into(),
            ));
        }
        content_verified = true;
    }

    let report = run_integrity_check(&conn)?;
    if !report.ok {
        return Err(AppError::Validation(format!(
            "Backup failed validation: {}",
            report.summary
        )));
    }

    let app_version: Option<String> = conn
        .query_row(
            "SELECT value FROM app_settings WHERE key = 'backup_app_version'",
            [],
            |row| row.get(0),
        )
        .ok();
    let backup_created_at: Option<String> = conn
        .query_row(
            "SELECT value FROM app_settings WHERE key = 'backup_created_at'",
            [],
            |row| row.get(0),
        )
        .ok();
    let businesses_count: i64 =
        conn.query_row("SELECT COUNT(*) FROM businesses", [], |row| row.get(0))?;

    Ok(ValidatedBackupInfo {
        businesses_count,
        schema_version: user_version,
        app_version,
        backup_created_at,
        content_verified,
    })
}

pub fn validate_backup_file(path: &Path) -> AppResult<i64> {
    Ok(validate_backup_file_info(path)?.businesses_count)
}

pub fn restore_backup(db: &Database, source_path: &Path) -> AppResult<RestoreResult> {
    // 1. Fully validate candidate backup BEFORE touching the live database
    let info = validate_backup_file_info(source_path)?;

    // 2. Create an automatic pre-restore safety copy of the current live DB
    let backups_dir = db.data_dir().join("backups");
    fs::create_dir_all(&backups_dir)?;
    let ts = Local::now().format("%Y%m%d-%H%M%S");
    let safety_path: PathBuf = backups_dir.join(format!("pre-restore-safety-{ts}.sqlite"));
    db.with_conn(|conn| vacuum_into(conn, &safety_path))?;

    // 3. Stage candidate next to the live DB, then atomically swap while connection is closed
    let staged = db.data_dir().join(format!(".restore-stage-{ts}.sqlite"));
    fs::copy(source_path, &staged)?;

    let swap_res = db.with_closed_for_swap(&safety_path, |live_path| {
        let wal = PathBuf::from(format!("{}-wal", live_path.display()));
        let shm = PathBuf::from(format!("{}-shm", live_path.display()));
        if wal.exists() {
            let _ = fs::remove_file(&wal);
        }
        if shm.exists() {
            let _ = fs::remove_file(&shm);
        }
        fs::rename(&staged, live_path)?;
        Ok(())
    });

    if staged.exists() {
        let _ = fs::remove_file(&staged);
    }
    swap_res?;

    Ok(RestoreResult {
        restored_from: source_path.to_string_lossy().to_string(),
        safety_backup_path: safety_path.to_string_lossy().to_string(),
        businesses_count: info.businesses_count,
    })
}
