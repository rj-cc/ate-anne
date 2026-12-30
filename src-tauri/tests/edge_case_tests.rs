use ate_anne_lib::backup;
use ate_anne_lib::domain::costing::{allocate_pro_rata, remove_weighted_average_cost};
use ate_anne_lib::domain::money::{validate_business_name, validate_currency, validate_theme};
use ate_anne_lib::services::business::{self, CreateBusinessInput};
use ate_anne_lib::services::finance::{
    self, AdjustBalanceInput, RecordExpenseInput, RecordOwnerEntryInput, RecordStockInInput,
    RecordTransferInput, StockInLineInput,
};
use ate_anne_lib::services::inventory::{self, CreateProductInput, OpeningStockInput};
use ate_anne_lib::services::reports;
use ate_anne_lib::services::sales::{self, NewSaleItemInput, NewSalePaymentInput, RecordSaleInput};
use ate_anne_lib::storage::connection::Database;
use rusqlite::Connection;
use tempfile::tempdir;

#[test]
fn last_units_cogs_rounding_leaves_exact_zero_value() {
    // 3 units for 1000 centavos (₱10.00): 333 + 333 + 334 = 1000 exact
    let db = Database::open_in_memory().unwrap();
    db.with_conn(|conn| {
        let biz = business::create_business(
            conn,
            CreateBusinessInput {
                name: "Rounding Test".into(),
                currency: Some("PHP".into()),
                low_stock_default: Some(0),
                low_stock_kilo_default: None,
                receipt_footer: None,
            },
        )?;
        let cash = biz.accounts[0].id;
        let prod = inventory::create_product(
            conn,
            CreateProductInput {
                business_id: biz.business.id,
                name: "Candy Pack".into(),
                sku: None,
                category_name: None,
                unit: Some("pcs".into()),
                sell_mode: None,
                default_price_centavos: 500,
                low_stock_threshold: None,
                notes: None,
            },
        )?;
        inventory::set_opening_stock(
            conn,
            OpeningStockInput {
                business_id: biz.business.id,
                product_id: prod.id,
                qty: 3,
                total_cost_centavos: 1000,
                note: None,
                local_date: Some("2026-12-01".into()),
            },
        )?;

        let mut total_cogs = 0i64;
        for _ in 0..3 {
            let sale = sales::record_sale(
                conn,
                RecordSaleInput {
                    is_credit: None,
                    customer_name: None,
                    due_date: None,
                    business_id: biz.business.id,
                    local_date: Some("2026-12-02".into()),
                    items: vec![NewSaleItemInput {
                        product_id: prod.id,
                        qty: 1,
                        unit_price_centavos: 500,
                        line_total_centavos: None,
                        entered_by_amount: None,
                    }],
                    discount_centavos: None,
                    payments: vec![NewSalePaymentInput {
                        account_id: cash,
                        amount_centavos: 500,
                    }],
                    change_account_id: None,
                    note: None,
                },
            )?;
            total_cogs += sale.cogs_centavos;
        }
        assert_eq!(total_cogs, 1000);
        let detail = inventory::get_product_detail(conn, biz.business.id, prod.id)?;
        assert_eq!(detail.product.stock_qty, 0);
        assert_eq!(detail.product.stock_value_centavos, 0);

        let report = backup::run_integrity_check(conn)?;
        assert!(report.ok, "{}", report.summary);
        Ok(())
    })
    .unwrap();
}

#[test]
fn large_values_and_pro_rata_shipping_do_not_overflow() {
    // ₱50,000,000.00 = 5_000_000_000 centavos across 3 lines with shipping
    let shares =
        allocate_pro_rata(&[5_000_000_000, 3_333_333_333, 1_666_666_667], 125_003).unwrap();
    assert_eq!(shares.iter().sum::<i64>(), 125_003);
    assert!(shares.iter().all(|&s| s > 0));

    let cogs = remove_weighted_average_cost(10_000, 5_000_000_000, 3_333).unwrap();
    assert_eq!(cogs, 1_666_500_000);
    let last_cogs =
        remove_weighted_average_cost(10_000 - 3_333, 5_000_000_000 - cogs, 10_000 - 3_333).unwrap();
    assert_eq!(cogs + last_cogs, 5_000_000_000);
}

#[test]
fn domain_input_validation_rejects_invalid_values() {
    assert!(validate_business_name("   ").is_err());
    assert!(validate_business_name(&"a".repeat(200)).is_err());
    assert_eq!(
        validate_business_name("  Kanto Mart  ").unwrap(),
        "Kanto Mart"
    );
    assert!(validate_currency("").is_err());
    assert!(validate_currency("TOOLONGCURRENCY").is_err());
    assert!(validate_currency("123").is_err());
    assert_eq!(validate_currency("php").unwrap(), "PHP");
    assert!(validate_theme("neon").is_err());
    assert_eq!(validate_theme("dark").unwrap(), "dark");
}

#[test]
fn voids_after_later_activity_and_negative_stock_block_on_stock_in_void() {
    let db = Database::open_in_memory().unwrap();
    db.with_conn(|conn| {
        let biz = business::create_business(
            conn,
            CreateBusinessInput {
                name: "Void Sequence Shop".into(),
                currency: Some("PHP".into()),
                low_stock_default: Some(2),
                low_stock_kilo_default: None,
                receipt_footer: None,
            },
        )?;
        let cash = biz.accounts[0].id;
        let gcash = biz.accounts[1].id;
        finance::adjust_balance(
            conn,
            AdjustBalanceInput {
                business_id: biz.business.id,
                account_id: cash,
                counted_balance_centavos: 500_000,
                reason: "Opening cash".into(),
                local_date: Some("2026-12-01".into()),
            },
        )?;

        let prod = inventory::create_product(
            conn,
            CreateProductInput {
                business_id: biz.business.id,
                name: "Tumbler".into(),
                sku: None,
                category_name: None,
                unit: Some("pcs".into()),
                sell_mode: None,
                default_price_centavos: 25_000,
                low_stock_threshold: None,
                notes: None,
            },
        )?;

        // 1. Stock in 10 units @ ₱100 each
        let si1 = finance::record_stock_in(
            conn,
            RecordStockInInput {
                is_opening: None,
                business_id: biz.business.id,
                account_id: Some(cash),
                local_date: Some("2026-12-01".into()),
                shipping_centavos: Some(0),
                supplier_note: Some("Batch 1".into()),
                lines: vec![StockInLineInput {
                    product_id: prod.id,
                    qty: 10,
                    line_amount_centavos: 100_000,
                }],
            },
        )?;

        // 2. Sell 6 units
        let sale = sales::record_sale(
            conn,
            RecordSaleInput {
                is_credit: None,
                customer_name: None,
                due_date: None,
                business_id: biz.business.id,
                local_date: Some("2026-12-02".into()),
                items: vec![NewSaleItemInput {
                    product_id: prod.id,
                    qty: 6,
                    unit_price_centavos: 25_000,
                    line_total_centavos: None,
                    entered_by_amount: None,
                }],
                discount_centavos: None,
                payments: vec![NewSalePaymentInput {
                    account_id: cash,
                    amount_centavos: 150_000,
                }],
                change_account_id: None,
                note: None,
            },
        )?;

        // 3. Attempting to void si1 while only 4 units remain must fail (would cause negative stock)
        assert!(finance::void_stock_in(conn, biz.business.id, si1.id, "Mistake").is_err());

        // 4. Stock in 5 more units at a higher cost (₱140 each)
        let _si2 = finance::record_stock_in(
            conn,
            RecordStockInInput {
                is_opening: None,
                business_id: biz.business.id,
                account_id: Some(cash),
                local_date: Some("2026-12-03".into()),
                shipping_centavos: Some(0),
                supplier_note: Some("Batch 2".into()),
                lines: vec![StockInLineInput {
                    product_id: prod.id,
                    qty: 5,
                    line_amount_centavos: 70_000,
                }],
            },
        )?;

        // 5. Void the earlier sale AFTER the second stock in
        sales::void_sale(conn, biz.business.id, sale.id, "Customer returned")?;

        // 6. Expense, owner entry, and transfer with fee, then void each
        let exp = finance::record_expense(
            conn,
            RecordExpenseInput {
                business_id: biz.business.id,
                account_id: cash,
                local_date: Some("2026-12-04".into()),
                category: "Supplies".into(),
                description: Some("Tape".into()),
                amount_centavos: 5_000,
            },
        )?;
        finance::void_expense(conn, biz.business.id, exp.id)?;

        let own = finance::record_owner_entry(
            conn,
            RecordOwnerEntryInput {
                business_id: biz.business.id,
                direction: "withdrawal".into(),
                account_id: cash,
                local_date: Some("2026-12-04".into()),
                amount_centavos: 10_000,
                tag: Some("Household".into()),
                note: None,
            },
        )?;
        finance::void_owner_entry(conn, biz.business.id, own.id)?;

        let tr = finance::record_transfer(
            conn,
            RecordTransferInput {
                business_id: biz.business.id,
                from_account_id: cash,
                to_account_id: gcash,
                local_date: Some("2026-12-04".into()),
                amount_centavos: 20_000,
                fee_centavos: Some(1_500),
                note: Some("Top up".into()),
            },
        )?;
        finance::void_transfer(conn, biz.business.id, tr.id)?;

        // Ledger and balances must reconcile 100%
        let report = backup::run_integrity_check(conn)?;
        assert!(report.ok, "{}", report.summary);
        let prod_det = inventory::get_product_detail(conn, biz.business.id, prod.id)?;
        assert_eq!(prod_det.product.stock_qty, 15);
        assert_eq!(prod_det.product.stock_value_centavos, 170_000);
        Ok(())
    })
    .unwrap();
}

#[test]
fn business_isolation_holds_across_all_entities_and_reports() {
    let db = Database::open_in_memory().unwrap();
    db.with_conn(|conn| {
        let b1 = business::create_business(
            conn,
            CreateBusinessInput {
                name: "Alpha Shop".into(),
                currency: Some("PHP".into()),
                low_stock_default: Some(0),
                low_stock_kilo_default: None,
                receipt_footer: None,
            },
        )?;
        let b2 = business::create_business(
            conn,
            CreateBusinessInput {
                name: "Beta Shop".into(),
                currency: Some("PHP".into()),
                low_stock_default: Some(0),
                low_stock_kilo_default: None,
                receipt_footer: None,
            },
        )?;

        let p1 = inventory::create_product(
            conn,
            CreateProductInput {
                business_id: b1.business.id,
                name: "Alpha Item".into(),
                sku: None,
                category_name: None,
                unit: None,
                sell_mode: None,
                default_price_centavos: 10_000,
                low_stock_threshold: None,
                notes: None,
            },
        )?;
        inventory::set_opening_stock(
            conn,
            OpeningStockInput {
                business_id: b1.business.id,
                product_id: p1.id,
                qty: 10,
                total_cost_centavos: 50_000,
                note: None,
                local_date: Some("2026-12-01".into()),
            },
        )?;

        // Cross-business sale attempt (B2 trying to sell B1's product) must fail
        assert!(sales::record_sale(
            conn,
            RecordSaleInput {
                is_credit: None,
                customer_name: None,
                due_date: None,
                business_id: b2.business.id,
                local_date: Some("2026-12-02".into()),
                items: vec![NewSaleItemInput {
                    product_id: p1.id,
                    qty: 1,
                    unit_price_centavos: 10_000,
                    line_total_centavos: None,
                    entered_by_amount: None,
                }],
                discount_centavos: None,
                payments: vec![NewSalePaymentInput {
                    account_id: b2.accounts[0].id,
                    amount_centavos: 10_000,
                }],
                change_account_id: None,
                note: None,
            },
        )
        .is_err());

        // Cross-business expense attempt (B2 using B1's account) must fail
        assert!(finance::record_expense(
            conn,
            RecordExpenseInput {
                business_id: b2.business.id,
                account_id: b1.accounts[0].id,
                local_date: Some("2026-12-02".into()),
                category: "Rent".into(),
                description: None,
                amount_centavos: 1_000,
            },
        )
        .is_err());

        // B1 records a sale; B2's report must remain 0
        sales::record_sale(
            conn,
            RecordSaleInput {
                is_credit: None,
                customer_name: None,
                due_date: None,
                business_id: b1.business.id,
                local_date: Some("2026-12-02".into()),
                items: vec![NewSaleItemInput {
                    product_id: p1.id,
                    qty: 2,
                    unit_price_centavos: 10_000,
                    line_total_centavos: None,
                    entered_by_amount: None,
                }],
                discount_centavos: None,
                payments: vec![NewSalePaymentInput {
                    account_id: b1.accounts[0].id,
                    amount_centavos: 20_000,
                }],
                change_account_id: None,
                note: None,
            },
        )?;

        let r2 = reports::get_report_summary(conn, b2.business.id, "2026-01-01", "2026-12-31")?;
        assert_eq!(r2.sales_count, 0);
        assert_eq!(r2.sales_total_centavos, 0);
        Ok(())
    })
    .unwrap();
}

#[test]
fn standalone_backup_content_checksum_detects_tampering_and_swap_rolls_back_on_error() {
    let dir = tempdir().unwrap();
    let db_path = dir.path().join("ate_anne.sqlite");
    let db = Database::open_file(&db_path).unwrap();

    db.with_conn(|conn| {
        business::create_business(
            conn,
            CreateBusinessInput {
                name: "Original Store".into(),
                currency: Some("PHP".into()),
                low_stock_default: Some(0),
                low_stock_kilo_default: None,
                receipt_footer: None,
            },
        )?;
        Ok(())
    })
    .unwrap();

    let entry = backup::create_backup(&db).unwrap();
    let backup_path = std::path::PathBuf::from(&entry.file_path);

    // Valid standalone backup passes content verification
    let info = backup::validate_backup_file_info(&backup_path).unwrap();
    assert!(info.content_verified);
    assert_eq!(info.businesses_count, 1);

    // Tamper with a row inside the standalone .sqlite file (still valid SQLite B-tree + ledgers!)
    let tampered_path = dir.path().join("tampered.sqlite");
    std::fs::copy(&backup_path, &tampered_path).unwrap();
    {
        let conn = Connection::open(&tampered_path).unwrap();
        conn.execute(
            "UPDATE businesses SET name = 'Hacked Store' WHERE name = 'Original Store'",
            [],
        )
        .unwrap();
    }
    let err = backup::validate_backup_file_info(&tampered_path).unwrap_err();
    assert!(
        err.to_string().contains("verification"),
        "Expected verification failure, got: {err}"
    );

    // Simulate a failed swap in with_closed_for_swap and confirm live DB rolls back cleanly
    let safety = dir.path().join("safety.sqlite");
    std::fs::copy(&backup_path, &safety).unwrap();
    let fail_res: Result<(), _> = db.with_closed_for_swap(&safety, |_live_path| {
        Err(ate_anne_lib::error::AppError::Internal(
            "Simulated disk error during swap".into(),
        ))
    });
    assert!(fail_res.is_err());

    // Live DB must still be open and contain Original Store
    let names = db
        .with_conn(|conn| {
            let list = ate_anne_lib::storage::business::list_businesses(conn, true)?;
            Ok(list.into_iter().map(|b| b.name).collect::<Vec<_>>())
        })
        .unwrap();
    assert_eq!(names, vec!["Original Store".to_string()]);
}
