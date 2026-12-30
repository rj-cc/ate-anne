use crate::error::{AppError, AppResult};
use crate::storage::migrations::run_migrations;
use rusqlite::Connection;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

#[derive(Clone)]
pub struct Database {
    conn: Arc<Mutex<Connection>>,
    db_path: Option<PathBuf>,
}

fn remove_wal_sidecars(live_path: &Path) {
    let wal = PathBuf::from(format!("{}-wal", live_path.display()));
    let shm = PathBuf::from(format!("{}-shm", live_path.display()));
    if wal.exists() {
        let _ = fs::remove_file(&wal);
    }
    if shm.exists() {
        let _ = fs::remove_file(&shm);
    }
}

impl Database {
    pub fn open_file(path: &Path) -> AppResult<Self> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| AppError::Internal(format!("Could not create data folder: {e}")))?;
        }
        let mut conn = Connection::open(path)?;
        configure_connection(&mut conn)?;
        // One-time safety copy before upgrading an existing on-disk database.
        let cur_ver: i64 = conn
            .query_row("PRAGMA user_version;", [], |row| row.get(0))
            .unwrap_or(0);
        if cur_ver > 0 && cur_ver < crate::backup::CURRENT_SCHEMA_VERSION {
            if let Some(parent) = path.parent() {
                let bdir = parent.join("backups");
                let _ = fs::create_dir_all(&bdir);
                let ts = chrono::Local::now().format("%Y%m%d-%H%M%S");
                let safety = bdir.join(format!(
                    "pre-upgrade-v{cur_ver}-to-v{}-{ts}.sqlite",
                    crate::backup::CURRENT_SCHEMA_VERSION
                ));
                if !safety.exists() {
                    let escaped = safety.to_string_lossy().replace('\'', "''");
                    let _ = conn.execute_batch(&format!("VACUUM INTO '{escaped}';"));
                }
            }
        }
        run_migrations_with_fk_off(&mut conn)?;
        Ok(Self {
            conn: Arc::new(Mutex::new(conn)),
            db_path: Some(path.to_path_buf()),
        })
    }

    pub fn open_in_memory() -> AppResult<Self> {
        let mut conn = Connection::open_in_memory()?;
        configure_connection(&mut conn)?;
        run_migrations_with_fk_off(&mut conn)?;
        Ok(Self {
            conn: Arc::new(Mutex::new(conn)),
            db_path: None,
        })
    }

    pub fn db_path(&self) -> Option<&Path> {
        self.db_path.as_deref()
    }

    pub fn data_dir(&self) -> PathBuf {
        self.db_path
            .as_deref()
            .and_then(|p| p.parent())
            .map(|p| p.to_path_buf())
            .unwrap_or_else(std::env::temp_dir)
    }

    pub fn with_conn<F, T>(&self, f: F) -> AppResult<T>
    where
        F: FnOnce(&mut Connection) -> AppResult<T>,
    {
        let mut guard = self
            .conn
            .lock()
            .map_err(|_| AppError::Internal("Database lock was poisoned.".into()))?;
        f(&mut guard)
    }

    /// Atomically swap the underlying SQLite file (used by validated restore).
    /// Runs swap_fn while holding the DB lock with the live connection temporarily closed.
    /// If swap_fn or reopening/migrating the new database fails, automatically rolls back
    /// from rollback_source so the live database and connection remain healthy.
    pub fn with_closed_for_swap<F, T>(&self, rollback_source: &Path, swap_fn: F) -> AppResult<T>
    where
        F: FnOnce(&Path) -> AppResult<T>,
    {
        let path = self.db_path.clone().ok_or_else(|| {
            AppError::Validation("Restore is not supported on an in-memory database.".into())
        })?;
        let mut guard = self
            .conn
            .lock()
            .map_err(|_| AppError::Internal("Database lock was poisoned.".into()))?;

        let _ = guard.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);");
        let placeholder = Connection::open_in_memory()?;
        let old = std::mem::replace(&mut *guard, placeholder);
        drop(old);

        let swap_result = swap_fn(&path);

        let reopen = |target: &Path| -> AppResult<Connection> {
            let mut fresh = Connection::open(target)?;
            configure_connection(&mut fresh)?;
            run_migrations_with_fk_off(&mut fresh)?;
            Ok(fresh)
        };

        match swap_result {
            Ok(val) => match reopen(&path) {
                Ok(fresh) => {
                    *guard = fresh;
                    Ok(val)
                }
                Err(reopen_err) => {
                    remove_wal_sidecars(&path);
                    let _ = fs::copy(rollback_source, &path);
                    if let Ok(restored) = reopen(&path) {
                        *guard = restored;
                    }
                    Err(AppError::Internal(format!(
                        "Could not open restored database; rolled back to previous data: {reopen_err}"
                    )))
                }
            },
            Err(swap_err) => {
                // Ensure the original file is intact and reopened
                if !path.exists() && rollback_source.exists() {
                    remove_wal_sidecars(&path);
                    let _ = fs::copy(rollback_source, &path);
                }
                if let Ok(restored) = reopen(&path) {
                    *guard = restored;
                } else if rollback_source.exists() {
                    remove_wal_sidecars(&path);
                    let _ = fs::copy(rollback_source, &path);
                    if let Ok(restored) = reopen(&path) {
                        *guard = restored;
                    }
                }
                Err(swap_err)
            }
        }
    }
}

/// Schema v2 rebuilds the accounts table, so foreign key enforcement is paused
/// while migrations run and switched back on afterwards.
fn run_migrations_with_fk_off(conn: &mut Connection) -> AppResult<()> {
    conn.pragma_update(None, "foreign_keys", "OFF")?;
    let result = run_migrations(conn);
    conn.pragma_update(None, "foreign_keys", "ON")?;
    let fk: i64 = conn.query_row("PRAGMA foreign_keys;", [], |row| row.get(0))?;
    if fk != 1 {
        return Err(AppError::Internal(
            "SQLite foreign_keys pragma failed to enable.".into(),
        ));
    }
    result
}

pub fn configure_connection(conn: &mut Connection) -> AppResult<()> {
    conn.execute_batch(
        "PRAGMA foreign_keys = ON;
         PRAGMA journal_mode = WAL;
         PRAGMA synchronous = FULL;
         PRAGMA busy_timeout = 5000;",
    )?;
    let fk: i64 = conn.query_row("PRAGMA foreign_keys;", [], |row| row.get(0))?;
    if fk != 1 {
        return Err(AppError::Internal(
            "SQLite foreign_keys pragma failed to enable.".into(),
        ));
    }
    Ok(())
}
