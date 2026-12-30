use ate_anne_lib::services::business::{create_business, CreateBusinessInput};
use ate_anne_lib::services::inventory::{
    adjust_stock, archive_product, create_product, get_inventory_overview, get_product_detail,
    record_damaged_lost, restore_product, set_opening_stock, update_product, AdjustStockInput,
    CreateProductInput, DamagedLostInput, OpeningStockInput, UpdateProductInput,
};
use ate_anne_lib::storage::connection::Database;
use rusqlite::params;

fn setup_two_businesses() -> (Database, i64, i64) {
    let db = Database::open_in_memory().unwrap();
    let a = db
        .with_conn(|c| {
            create_business(
                c,
                CreateBusinessInput {
                    name: "Shop A".into(),
                    currency: None,
                    low_stock_default: Some(5),
                    low_stock_kilo_default: None,
                    receipt_footer: None,
                },
            )
        })
        .unwrap();
    let b = db
        .with_conn(|c| {
            create_business(
                c,
                CreateBusinessInput {
                    name: "Shop B".into(),
                    currency: None,
                    low_stock_default: Some(3),
                    low_stock_kilo_default: None,
                    receipt_footer: None,
                },
            )
        })
        .unwrap();
    (db, a.business.id, b.business.id)
}

#[test]
fn opening_stock_adjustments_damaged_lost_and_ledger_consistency() {
    let (db, biz_a, _biz_b) = setup_two_businesses();

    let prod = db
        .with_conn(|c| {
            create_product(
                c,
                CreateProductInput {
                    business_id: biz_a,
                    name: "Iced Coffee".into(),
                    default_price_centavos: 12000,
                    sku: Some("IC-01".into()),
                    category_name: Some("Drinks".into()),
                    unit: Some("cup".into()),
                    sell_mode: None,
                    low_stock_threshold: Some(4),
                    notes: None,
                },
            )
        })
        .unwrap();
    assert_eq!(prod.stock_qty, 0);
    assert!(!prod.opening_done);

    let after_open = db
        .with_conn(|c| {
            set_opening_stock(
                c,
                OpeningStockInput {
                    business_id: biz_a,
                    product_id: prod.id,
                    qty: 10,
                    total_cost_centavos: 60000,
                    note: None,
                    local_date: Some("2026-12-29".into()),
                },
            )
        })
        .unwrap();
    assert!(after_open.product.opening_done);
    assert_eq!(after_open.product.stock_qty, 10);
    assert_eq!(after_open.product.stock_value_centavos, 60000);
    assert_eq!(after_open.product.avg_cost_centavos, 6000);

    assert!(db
        .with_conn(|c| {
            set_opening_stock(
                c,
                OpeningStockInput {
                    business_id: biz_a,
                    product_id: prod.id,
                    qty: 5,
                    total_cost_centavos: 30000,
                    note: None,
                    local_date: None,
                },
            )
        })
        .is_err());

    let after_dmg = db
        .with_conn(|c| {
            record_damaged_lost(
                c,
                DamagedLostInput {
                    business_id: biz_a,
                    product_id: prod.id,
                    qty: 3,
                    actual_qty: None,
                    reason: "Spilled".into(),
                    local_date: Some("2026-12-29".into()),
                },
            )
        })
        .unwrap();
    assert_eq!(after_dmg.product.stock_qty, 7);
    assert_eq!(after_dmg.product.stock_value_centavos, 42000);

    let neg_err = db.with_conn(|c| {
        record_damaged_lost(
            c,
            DamagedLostInput {
                business_id: biz_a,
                product_id: prod.id,
                qty: 8,
                actual_qty: None,
                reason: "Too many".into(),
                local_date: None,
            },
        )
    });
    assert!(neg_err.is_err());

    let after_adj_in = db
        .with_conn(|c| {
            adjust_stock(
                c,
                AdjustStockInput {
                    business_id: biz_a,
                    product_id: prod.id,
                    counted_qty: 11,
                    added_unit_cost_centavos: Some(7000),
                    reason: "Found extra pack".into(),
                    local_date: Some("2026-12-29".into()),
                },
            )
        })
        .unwrap();
    assert_eq!(after_adj_in.product.stock_qty, 11);
    assert_eq!(after_adj_in.product.stock_value_centavos, 70000);

    let after_adj_out = db
        .with_conn(|c| {
            adjust_stock(
                c,
                AdjustStockInput {
                    business_id: biz_a,
                    product_id: prod.id,
                    counted_qty: 4,
                    added_unit_cost_centavos: None,
                    reason: "Physical count".into(),
                    local_date: Some("2026-12-29".into()),
                },
            )
        })
        .unwrap();
    assert_eq!(after_adj_out.product.stock_qty, 4);
    assert_eq!(after_adj_out.movements.len(), 4);

    let (ledger_qty, ledger_val): (i64, i64) = db
        .with_conn(|c| {
            c.query_row(
                "SELECT COALESCE(SUM(qty_delta), 0), COALESCE(SUM(value_delta_centavos), 0)
                 FROM stock_movements
                 WHERE business_id = ?1 AND product_id = ?2",
                params![biz_a, prod.id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .map_err(Into::into)
        })
        .unwrap();
    assert_eq!(ledger_qty, after_adj_out.product.stock_qty);
    assert_eq!(ledger_val, after_adj_out.product.stock_value_centavos);

    let overview = db
        .with_conn(|c| get_inventory_overview(c, biz_a, None, None, false))
        .unwrap();
    assert_eq!(overview.low_stock_count, 1);
    assert_eq!(overview.out_of_stock_count, 0);
    assert_eq!(overview.total_inventory_value_centavos, ledger_val);
}

#[test]
fn product_crud_search_archive_and_business_isolation() {
    let (db, biz_a, biz_b) = setup_two_businesses();

    let p1 = db
        .with_conn(|c| {
            create_product(
                c,
                CreateProductInput {
                    business_id: biz_a,
                    name: "Matcha Latte".into(),
                    default_price_centavos: 15000,
                    sku: None,
                    category_name: Some("Tea".into()),
                    unit: None,
                    sell_mode: None,
                    low_stock_threshold: None,
                    notes: None,
                },
            )
        })
        .unwrap();

    let updated = db
        .with_conn(|c| {
            update_product(
                c,
                UpdateProductInput {
                    business_id: biz_a,
                    product_id: p1.id,
                    name: "Matcha Latte Large".into(),
                    default_price_centavos: 17500,
                    sku: Some("ML-L".into()),
                    category_name: Some("Tea".into()),
                    unit: Some("cup".into()),
                    sell_mode: None,
                    low_stock_threshold: Some(2),
                    notes: Some("Best seller".into()),
                },
            )
        })
        .unwrap();
    assert_eq!(updated.name, "Matcha Latte Large");
    assert_eq!(updated.default_price_centavos, 17500);

    let overview_b = db
        .with_conn(|c| get_inventory_overview(c, biz_b, None, None, true))
        .unwrap();
    assert!(overview_b.products.is_empty());
    assert!(db
        .with_conn(|c| get_product_detail(c, biz_b, p1.id))
        .is_err());

    let arch = db.with_conn(|c| archive_product(c, biz_a, p1.id)).unwrap();
    assert!(arch.archived_at.is_some());
    assert!(db
        .with_conn(|c| get_inventory_overview(c, biz_a, None, None, false))
        .unwrap()
        .products
        .is_empty());
    let rest = db.with_conn(|c| restore_product(c, biz_a, p1.id)).unwrap();
    assert!(rest.archived_at.is_none());
}
