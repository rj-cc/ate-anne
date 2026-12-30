use crate::domain::money::Centavos;
use crate::error::{AppError, AppResult};

/// Compute the cost (in centavos) removed from inventory when remove_qty units leave stock,
/// using moving weighted average on total value.
/// - Blocks negative stock (no override).
/// - When removing all remaining units, returns the exact remaining value (zero rounding drift).
pub fn remove_weighted_average_cost(
    stock_qty: i64,
    stock_value_centavos: i64,
    remove_qty: i64,
) -> AppResult<i64> {
    if remove_qty <= 0 {
        return Err(AppError::Validation(
            "Quantity must be greater than zero.".into(),
        ));
    }
    if stock_qty < 0 || stock_value_centavos < 0 {
        return Err(AppError::Internal(
            "Invalid negative stock state encountered.".into(),
        ));
    }
    if remove_qty > stock_qty {
        return Err(AppError::Validation(format!(
            "Not enough stock: only {stock_qty} left, cannot remove {remove_qty}. Adjust stock first."
        )));
    }
    if remove_qty == stock_qty {
        return Ok(stock_value_centavos);
    }
    let numerator = (stock_value_centavos as i128) * (remove_qty as i128) + (stock_qty as i128) / 2;
    let removed = (numerator / (stock_qty as i128)) as i64;
    Ok(removed.clamp(0, stock_value_centavos))
}

/// Derived average unit cost in centavos for display only.
pub fn average_unit_cost_centavos(stock_qty: i64, stock_value_centavos: i64) -> i64 {
    if stock_qty <= 0 || stock_value_centavos <= 0 {
        return 0;
    }
    (((stock_value_centavos as i128) + (stock_qty as i128) / 2) / (stock_qty as i128)) as i64
}

/// Allocate total centavos across items proportionally to weights, using largest-remainder
/// rounding so the returned shares always sum to total exactly.
pub fn allocate_pro_rata(weights: &[i64], total: i64) -> AppResult<Vec<i64>> {
    if weights.is_empty() {
        if total == 0 {
            return Ok(vec![]);
        }
        return Err(AppError::Validation(
            "Cannot allocate amount across zero items.".into(),
        ));
    }
    if total < 0 {
        return Err(AppError::Validation(
            "Amount to allocate cannot be negative.".into(),
        ));
    }
    if total == 0 {
        return Ok(vec![0; weights.len()]);
    }
    if weights.iter().any(|&w| w < 0) {
        return Err(AppError::Validation(
            "Allocation weights cannot be negative.".into(),
        ));
    }

    let weight_sum: i128 = weights.iter().map(|&w| w as i128).sum();
    let effective_weights: Vec<i128> = if weight_sum == 0 {
        vec![1; weights.len()]
    } else {
        weights.iter().map(|&w| w as i128).collect()
    };
    let denom: i128 = effective_weights.iter().sum();

    let mut shares = vec![0i64; weights.len()];
    let mut remainders: Vec<(usize, i128)> = Vec::with_capacity(weights.len());
    let mut assigned: i64 = 0;

    for (idx, &w) in effective_weights.iter().enumerate() {
        let num = (total as i128) * w;
        let floor_val = (num / denom) as i64;
        let rem = num % denom;
        shares[idx] = floor_val;
        assigned += floor_val;
        remainders.push((idx, rem));
    }

    let mut leftover = total - assigned;
    remainders.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    for (idx, _) in remainders {
        if leftover <= 0 {
            break;
        }
        shares[idx] += 1;
        leftover -= 1;
    }

    Ok(shares)
}

/// Average cost per display unit in centavos:
/// - for 'piece': centavos per piece
/// - for 'kilo': centavos per kilogram (stock_qty is stored in integer grams)
pub fn average_cost_per_unit_centavos(
    stock_qty: i64,
    stock_value_centavos: Centavos,
    sell_mode: &str,
) -> Option<Centavos> {
    if stock_qty <= 0 {
        return None;
    }
    let scaled = if sell_mode == "kilo" {
        (stock_value_centavos as i128) * 1000
    } else {
        stock_value_centavos as i128
    };
    let avg = (scaled + (stock_qty as i128) / 2) / (stock_qty as i128);
    Some(avg as i64)
}

/// Exact integer-rounded line total in centavos for a kilo item sold by weight.
/// qty_grams is integer grams; price_per_kg_centavos is centavos per 1000g.
pub fn compute_kilo_line_total(qty_grams: i64, price_per_kg_centavos: Centavos) -> Centavos {
    let num = (qty_grams as i128) * (price_per_kg_centavos as i128) + 500;
    (num / 1000) as i64
}

/// Exact integer-rounded grams for a kilo item sold by peso amount.
/// Example: ₱100 (10000 centavos) at ₱56/kg (5600 centavos) -> 1786 grams (1.786 kg).
pub fn grams_for_peso_amount(
    amount_centavos: Centavos,
    price_per_kg_centavos: Centavos,
) -> AppResult<i64> {
    if amount_centavos <= 0 {
        return Err(AppError::Validation(
            "Amount must be greater than zero.".into(),
        ));
    }
    if price_per_kg_centavos <= 0 {
        return Err(AppError::Validation(
            "Price per kilo must be greater than zero.".into(),
        ));
    }
    let num = (amount_centavos as i128) * 1000 + (price_per_kg_centavos as i128) / 2;
    let grams = (num / (price_per_kg_centavos as i128)) as i64;
    if grams <= 0 {
        return Err(AppError::Validation(
            "Amount is too small to equal at least 1 gram.".into(),
        ));
    }
    Ok(grams)
}

/// Format an integer quantity for reports/CSV/text: pieces as integer, kilo grams as decimal kg (e.g. 1.786 kg).
pub fn format_qty_for_mode(qty: i64, sell_mode: &str) -> String {
    if sell_mode == "kilo" {
        let sign = if qty < 0 { "-" } else { "" };
        let abs = qty.unsigned_abs();
        let whole = abs / 1000;
        let frac = abs % 1000;
        format!("{sign}{whole}.{frac:03} kg")
    } else {
        format!("{qty}")
    }
}

/// Format numeric quantity for CSV cells (integer for piece, 3-decimal kg for kilo).
pub fn format_qty_csv(qty: i64, sell_mode: &str) -> String {
    if sell_mode == "kilo" {
        let sign = if qty < 0 { "-" } else { "" };
        let abs = qty.unsigned_abs();
        let whole = abs / 1000;
        let frac = abs % 1000;
        format!("{sign}{whole}.{frac:03}")
    } else {
        format!("{qty}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn weighted_average_blocks_negative_stock() {
        assert!(remove_weighted_average_cost(3, 3000, 4).is_err());
        assert!(remove_weighted_average_cost(0, 0, 1).is_err());
    }

    #[test]
    fn weighted_average_exact_remainder_on_last_units() {
        let c1 = remove_weighted_average_cost(3, 1000, 1).unwrap();
        let c2 = remove_weighted_average_cost(2, 1000 - c1, 1).unwrap();
        let c3 = remove_weighted_average_cost(1, 1000 - c1 - c2, 1).unwrap();
        assert_eq!(c1 + c2 + c3, 1000);
    }

    #[test]
    fn pro_rata_allocation_sums_exactly() {
        let shares = allocate_pro_rata(&[100, 100, 100], 1000).unwrap();
        assert_eq!(shares.iter().sum::<i64>(), 1000);
        assert_eq!(shares, vec![334, 333, 333]);

        let uneven = allocate_pro_rata(&[240000, 276200], 18000).unwrap();
        assert_eq!(uneven.iter().sum::<i64>(), 18000);
    }
}
