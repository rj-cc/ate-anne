use crate::domain::money::Centavos;
use crate::error::{AppError, AppResult};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

pub const DEFAULT_ACCOUNTS: [(&str, &str, i64); 4] = [
    ("Cash", "cash", 1),
    ("GCash", "ewallet", 2),
    ("Maya", "ewallet", 3),
    ("Bank", "bank", 4),
];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Business {
    pub id: i64,
    pub name: String,
    pub status: String,
    pub created_at: String,
    pub archived_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BusinessSettings {
    pub business_id: i64,
    pub currency: String,
    pub low_stock_default: i64,
    pub low_stock_kilo_default: i64,
    pub receipt_footer: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub id: i64,
    pub business_id: i64,
    pub name: String,
    pub kind: String,
    pub balance_centavos: Centavos,
    pub sort_order: i64,
    pub archived_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BusinessDetail {
    pub business: Business,
    pub settings: BusinessSettings,
    pub accounts: Vec<Account>,
}

pub fn list_businesses(conn: &Connection, include_archived: bool) -> AppResult<Vec<Business>> {
    let sql = if include_archived {
        "SELECT id, name, status, created_at, archived_at
         FROM businesses
         ORDER BY CASE WHEN status = 'active' THEN 0 ELSE 1 END, id ASC"
    } else {
        "SELECT id, name, status, created_at, archived_at
         FROM businesses
         WHERE status = 'active'
         ORDER BY id ASC"
    };
    let mut stmt = conn.prepare(sql)?;
    let rows = stmt.query_map([], |row| {
        Ok(Business {
            id: row.get(0)?,
            name: row.get(1)?,
            status: row.get(2)?,
            created_at: row.get(3)?,
            archived_at: row.get(4)?,
        })
    })?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r?);
    }
    Ok(out)
}

pub fn find_business(conn: &Connection, business_id: i64) -> AppResult<Option<Business>> {
    conn.query_row(
        "SELECT id, name, status, created_at, archived_at FROM businesses WHERE id = ?1",
        params![business_id],
        |row| {
            Ok(Business {
                id: row.get(0)?,
                name: row.get(1)?,
                status: row.get(2)?,
                created_at: row.get(3)?,
                archived_at: row.get(4)?,
            })
        },
    )
    .optional()
    .map_err(Into::into)
}

pub fn get_business_settings(conn: &Connection, business_id: i64) -> AppResult<BusinessSettings> {
    conn.query_row(
        "SELECT business_id, currency, low_stock_default, low_stock_kilo_default, receipt_footer
         FROM business_settings
         WHERE business_id = ?1",
        params![business_id],
        |row| {
            Ok(BusinessSettings {
                business_id: row.get(0)?,
                currency: row.get(1)?,
                low_stock_default: row.get(2)?,
                low_stock_kilo_default: row.get(3)?,
                receipt_footer: row.get(4)?,
            })
        },
    )
    .optional()?
    .ok_or_else(|| AppError::NotFound(format!("Settings not found for business {business_id}.")))
}

pub fn list_accounts(conn: &Connection, business_id: i64) -> AppResult<Vec<Account>> {
    let mut stmt = conn.prepare(
        "SELECT id, business_id, name, kind, balance_centavos, sort_order, archived_at
         FROM accounts
         WHERE business_id = ?1 AND archived_at IS NULL
         ORDER BY sort_order ASC, id ASC",
    )?;
    let rows = stmt.query_map(params![business_id], |row| {
        Ok(Account {
            id: row.get(0)?,
            business_id: row.get(1)?,
            name: row.get(2)?,
            kind: row.get(3)?,
            balance_centavos: row.get(4)?,
            sort_order: row.get(5)?,
            archived_at: row.get(6)?,
        })
    })?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r?);
    }
    Ok(out)
}

pub fn get_app_setting(conn: &Connection, key: &str) -> AppResult<Option<String>> {
    conn.query_row(
        "SELECT value FROM app_settings WHERE key = ?1",
        params![key],
        |row| row.get(0),
    )
    .optional()
    .map_err(Into::into)
}

pub fn set_app_setting(conn: &Connection, key: &str, value: &str) -> AppResult<()> {
    conn.execute(
        "INSERT INTO app_settings (key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )?;
    Ok(())
}

pub fn delete_app_setting(conn: &Connection, key: &str) -> AppResult<()> {
    conn.execute("DELETE FROM app_settings WHERE key = ?1", params![key])?;
    Ok(())
}
