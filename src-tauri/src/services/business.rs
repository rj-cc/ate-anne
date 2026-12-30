use crate::domain::money::{validate_business_name, validate_currency, validate_theme};
use crate::error::{AppError, AppResult};
use crate::storage::business::{
    delete_app_setting, find_business, get_app_setting, get_business_settings, list_accounts,
    list_businesses, set_app_setting, Business, BusinessDetail, DEFAULT_ACCOUNTS,
};
use chrono::Utc;
use rusqlite::{params, Connection, TransactionBehavior};
use serde::{Deserialize, Serialize};

const KEY_LAST_BUSINESS_ID: &str = "last_business_id";
const KEY_THEME: &str = "theme";
const KEY_DATE_FORMAT: &str = "date_format";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartupState {
    pub active_business: Option<BusinessDetail>,
    pub businesses: Vec<Business>,
    pub theme: String,
    pub date_format: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateBusinessInput {
    pub name: String,
    pub currency: Option<String>,
    pub low_stock_default: Option<i64>,
    pub low_stock_kilo_default: Option<i64>,
    pub receipt_footer: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateBusinessInput {
    pub business_id: i64,
    pub name: String,
    pub currency: Option<String>,
    pub low_stock_default: Option<i64>,
    pub low_stock_kilo_default: Option<i64>,
    pub receipt_footer: Option<String>,
}

pub fn get_startup_state(conn: &Connection) -> AppResult<StartupState> {
    let businesses = list_businesses(conn, true)?;
    let theme = get_app_setting(conn, KEY_THEME)?.unwrap_or_else(|| "system".into());
    let date_format =
        get_app_setting(conn, KEY_DATE_FORMAT)?.unwrap_or_else(|| "MMM D, YYYY".into());

    let last_id = get_app_setting(conn, KEY_LAST_BUSINESS_ID)?.and_then(|v| v.parse::<i64>().ok());

    let active_business = match last_id {
        Some(id) => match find_business(conn, id)? {
            Some(biz) if biz.status == "active" => Some(load_detail(conn, biz)?),
            _ => None,
        },
        None => None,
    };

    Ok(StartupState {
        active_business,
        businesses,
        theme,
        date_format,
    })
}

pub fn get_business_detail(conn: &Connection, business_id: i64) -> AppResult<BusinessDetail> {
    let biz = find_business(conn, business_id)?
        .ok_or_else(|| AppError::NotFound(format!("Business {business_id} was not found.")))?;
    load_detail(conn, biz)
}

pub fn create_business(
    conn: &mut Connection,
    input: CreateBusinessInput,
) -> AppResult<BusinessDetail> {
    let name = validate_business_name(&input.name)?;
    let currency = match input.currency {
        Some(ref c) if !c.trim().is_empty() => validate_currency(c)?,
        _ => "PHP".to_string(),
    };
    let low_stock_default = input.low_stock_default.unwrap_or(5);
    let low_stock_kilo_default = input.low_stock_kilo_default.unwrap_or(1000);
    if low_stock_default < 0 || low_stock_kilo_default < 0 {
        return Err(AppError::Validation(
            "Default low-stock threshold cannot be negative.".into(),
        ));
    }
    let receipt_footer = input.receipt_footer.unwrap_or_default().trim().to_string();
    let now = Utc::now().to_rfc3339();

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    tx.execute(
        "INSERT INTO businesses (name, status, created_at) VALUES (?1, 'active', ?2)",
        params![name, now],
    )?;
    let business_id = tx.last_insert_rowid();

    tx.execute(
        "INSERT INTO business_settings (business_id, currency, low_stock_default, low_stock_kilo_default, receipt_footer)
         VALUES (?1, ?2, ?3, ?4, ?5)",
        params![business_id, currency, low_stock_default, low_stock_kilo_default, receipt_footer],
    )?;

    for (acct_name, kind, sort_order) in DEFAULT_ACCOUNTS {
        tx.execute(
            "INSERT INTO accounts (business_id, name, kind, balance_centavos, sort_order)
             VALUES (?1, ?2, ?3, 0, ?4)",
            params![business_id, acct_name, kind, sort_order],
        )?;
    }

    set_app_setting(&tx, KEY_LAST_BUSINESS_ID, &business_id.to_string())?;
    tx.commit()?;

    get_business_detail(conn, business_id)
}

pub fn update_business(
    conn: &mut Connection,
    input: UpdateBusinessInput,
) -> AppResult<BusinessDetail> {
    let name = validate_business_name(&input.name)?;
    let low_stock_default = input.low_stock_default;
    if let Some(v) = low_stock_default {
        if v < 0 {
            return Err(AppError::Validation(
                "Default low-stock threshold cannot be negative.".into(),
            ));
        }
    }
    let currency = match input.currency {
        Some(ref c) if !c.trim().is_empty() => Some(validate_currency(c)?),
        _ => None,
    };

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let existing = find_business(&tx, input.business_id)?.ok_or_else(|| {
        AppError::NotFound(format!("Business {} was not found.", input.business_id))
    })?;
    if existing.status != "active" {
        return Err(AppError::Conflict(
            "Restore this business before editing it.".into(),
        ));
    }

    tx.execute(
        "UPDATE businesses SET name = ?1 WHERE id = ?2",
        params![name, input.business_id],
    )?;

    let current_settings = get_business_settings(&tx, input.business_id)?;
    let next_currency = currency.unwrap_or(current_settings.currency);
    let next_low = low_stock_default.unwrap_or(current_settings.low_stock_default);
    let next_footer = input
        .receipt_footer
        .map(|s| s.trim().to_string())
        .unwrap_or(current_settings.receipt_footer);

    tx.execute(
        "UPDATE business_settings
         SET currency = ?1, low_stock_default = ?2, receipt_footer = ?3
         WHERE business_id = ?4",
        params![next_currency, next_low, next_footer, input.business_id],
    )?;

    tx.commit()?;
    get_business_detail(conn, input.business_id)
}

pub fn archive_business(conn: &mut Connection, business_id: i64) -> AppResult<Business> {
    let now = Utc::now().to_rfc3339();
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let existing = find_business(&tx, business_id)?
        .ok_or_else(|| AppError::NotFound(format!("Business {business_id} was not found.")))?;
    if existing.status == "archived" {
        return Err(AppError::Conflict("Business is already archived.".into()));
    }

    tx.execute(
        "UPDATE businesses SET status = 'archived', archived_at = ?1 WHERE id = ?2",
        params![now, business_id],
    )?;

    if let Some(last) = get_app_setting(&tx, KEY_LAST_BUSINESS_ID)? {
        if last == business_id.to_string() {
            delete_app_setting(&tx, KEY_LAST_BUSINESS_ID)?;
        }
    }

    tx.commit()?;
    find_business(conn, business_id)?
        .ok_or_else(|| AppError::NotFound(format!("Business {business_id} was not found.")))
}

pub fn restore_business(conn: &mut Connection, business_id: i64) -> AppResult<BusinessDetail> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let existing = find_business(&tx, business_id)?
        .ok_or_else(|| AppError::NotFound(format!("Business {business_id} was not found.")))?;
    if existing.status == "active" {
        return Err(AppError::Conflict("Business is already active.".into()));
    }

    tx.execute(
        "UPDATE businesses SET status = 'active', archived_at = NULL WHERE id = ?1",
        params![business_id],
    )?;
    tx.commit()?;
    get_business_detail(conn, business_id)
}

pub fn switch_business(conn: &mut Connection, business_id: i64) -> AppResult<BusinessDetail> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let biz = find_business(&tx, business_id)?
        .ok_or_else(|| AppError::NotFound(format!("Business {business_id} was not found.")))?;
    if biz.status != "active" {
        return Err(AppError::Conflict(
            "Archived businesses cannot be opened. Restore it first.".into(),
        ));
    }
    set_app_setting(&tx, KEY_LAST_BUSINESS_ID, &business_id.to_string())?;
    tx.commit()?;
    load_detail(conn, biz)
}

pub fn set_theme(conn: &mut Connection, theme: &str) -> AppResult<String> {
    let valid = validate_theme(theme)?;
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    set_app_setting(&tx, KEY_THEME, &valid)?;
    tx.commit()?;
    Ok(valid)
}

fn load_detail(conn: &Connection, business: Business) -> AppResult<BusinessDetail> {
    let settings = get_business_settings(conn, business.id)?;
    let accounts = list_accounts(conn, business.id)?;
    Ok(BusinessDetail {
        business,
        settings,
        accounts,
    })
}

pub fn get_app_language(conn: &Connection) -> AppResult<String> {
    let val = crate::storage::business::get_app_setting(conn, "language")?;
    Ok(match val.as_deref() {
        Some("fil") => "fil".to_string(),
        _ => "en".to_string(),
    })
}

pub fn set_app_language(conn: &Connection, language: &str) -> AppResult<String> {
    let normalized = match language.trim().to_lowercase().as_str() {
        "fil" | "tl" => "fil",
        "en" => "en",
        _ => {
            return Err(AppError::Validation(
                "Language must be 'en' or 'fil'.".into(),
            ))
        }
    };
    crate::storage::business::set_app_setting(conn, "language", normalized)?;
    Ok(normalized.to_string())
}
