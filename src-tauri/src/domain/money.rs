use crate::error::{AppError, AppResult};

pub type Centavos = i64;

pub fn validate_business_name(raw: &str) -> AppResult<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(AppError::Validation(
            "Business name cannot be empty.".into(),
        ));
    }
    if trimmed.chars().count() > 80 {
        return Err(AppError::Validation(
            "Business name must be 80 characters or fewer.".into(),
        ));
    }
    Ok(trimmed.to_string())
}

pub fn validate_currency(raw: &str) -> AppResult<String> {
    let trimmed = raw.trim().to_uppercase();
    if trimmed.is_empty() || trimmed.len() > 8 || !trimmed.chars().all(|c| c.is_ascii_alphabetic())
    {
        return Err(AppError::Validation(
            "Currency must be a short alphabetic code such as PHP.".into(),
        ));
    }
    Ok(trimmed)
}

pub fn validate_theme(raw: &str) -> AppResult<String> {
    match raw {
        "system" | "light" | "dark" => Ok(raw.to_string()),
        _ => Err(AppError::Validation(
            "Theme must be system, light, or dark.".into(),
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn trims_and_validates_business_name() {
        assert_eq!(validate_business_name("  Tindahan  ").unwrap(), "Tindahan");
        assert!(validate_business_name("   ").is_err());
        assert!(validate_business_name(&"a".repeat(81)).is_err());
    }

    #[test]
    fn validates_currency_and_theme() {
        assert_eq!(validate_currency(" php ").unwrap(), "PHP");
        assert!(validate_currency("123").is_err());
        assert_eq!(validate_theme("dark").unwrap(), "dark");
        assert!(validate_theme("sepia").is_err());
    }
}
