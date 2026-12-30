use serde::Serialize;
use thiserror::Error;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InsufficientFundsDetails {
    pub account_id: i64,
    pub account_name: String,
    pub available_centavos: i64,
    pub required_centavos: i64,
    pub shortfall_centavos: i64,
}

#[derive(Debug, Error)]
pub enum AppError {
    #[error("{0}")]
    Validation(String),

    #[error("{0}")]
    NotFound(String),

    #[error("{0}")]
    Conflict(String),

    #[error("{message}")]
    InsufficientFunds {
        message: String,
        details: InsufficientFundsDetails,
    },

    #[error("Database error: {0}")]
    Database(#[from] rusqlite::Error),

    #[error("Migration error: {0}")]
    Migration(#[from] rusqlite_migration::Error),

    #[error("File error: {0}")]
    Io(#[from] std::io::Error),

    #[error("Internal error: {0}")]
    Internal(String),
}

#[derive(Debug, Serialize)]
struct SerializedError<'a> {
    code: &'static str,
    message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    details: Option<&'a InsufficientFundsDetails>,
}

impl Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        let (code, details) = match self {
            AppError::Validation(_) => ("VALIDATION", None),
            AppError::NotFound(_) => ("NOT_FOUND", None),
            AppError::Conflict(_) => ("CONFLICT", None),
            AppError::InsufficientFunds { details, .. } => ("INSUFFICIENT_FUNDS", Some(details)),
            AppError::Database(_) => ("DATABASE", None),
            AppError::Migration(_) => ("MIGRATION", None),
            AppError::Io(_) => ("IO", None),
            AppError::Internal(_) => ("INTERNAL", None),
        };
        SerializedError {
            code,
            message: self.to_string(),
            details,
        }
        .serialize(serializer)
    }
}

pub type AppResult<T> = Result<T, AppError>;
