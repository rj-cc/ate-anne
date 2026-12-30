use ate_anne_lib::backup;
use ate_anne_lib::domain::costing::{compute_kilo_line_total, grams_for_peso_amount};
use ate_anne_lib::services::business::{
    create_business, get_app_language, get_business_detail, set_app_language, CreateBusinessInput,
};
use ate_anne_lib::services::corrections::{correct_sale, CorrectSaleInput};
use ate_anne_lib::services::finance::{
    record_stock_in, set_starting_balances, RecordStockInInput, SetStartingBalancesInput,
    StartingBalanceEntry, StockInLineInput,
};
use ate_anne_lib::services::import::{
    import_products, preview_import_from_list, ExportedProductItem, ImportProductsInput,
};
use ate_anne_lib::services::inventory::{
    create_product, get_inventory_overview, record_damaged_lost, update_product,
    update_product_price, CreateProductInput, DamagedLostInput, UpdateProductInput,
};
use ate_anne_lib::services::sales::list_pending_payments;
use ate_anne_lib::services::sales::{
    collect_credit_payment, get_sale_detail, record_sale, void_sale, CollectCreditInput,
    NewSaleItemInput, NewSalePaymentInput, RecordSaleInput,
};
use ate_anne_lib::storage::business::list_accounts;
use ate_anne_lib::storage::connection::Database;
use ate_anne_lib::storage::inventory::find_product;
use ate_anne_lib::storage::reports::{query_dashboard_summary, query_report_summary};
use rusqlite::{params, Connection};
use std::path::PathBuf;
use tempfile::tempdir;

fn make_biz(conn: &mut Connection, name: &str) -> (i64, i64, i64) {
    let b = create_business(
        conn,
        CreateBusinessInput {
            name: name.into(),
            currency: None,
            low_stock_default: None,
            low_stock_kilo_default: None,
            receipt_footer: None,
        },
    )
    .unwrap();
    let cash = b.accounts.iter().find(|a| a.name == "Cash").unwrap().id;
    let gcash = b.accounts.iter().find(|a| a.name == "GCash").unwrap().id;
    (b.business.id, cash, gcash)
}

#[test]
fn restore_real_v1_1_0_backup_and_continue_operations() {
    let fixture =
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/real-v1_1_0-backup.sqlite");
    assert!(fixture.exists(), "real v1.1.0 backup fixture must exist");

    let dir = tempdir().unwrap();
    let db = Database::open_file(&dir.path().join("ate-anne.sqlite")).unwrap();

    // Restore the real v1.1.0 backup into v1.3.0
    backup::restore_backup(&db, &fixture).unwrap();

    let (bid, cash_id, gcash_id, utang_sale_id) = db
        .with_conn(|c| {
            let integrity = backup::run_integrity_check(c)?;
            assert!(
                integrity.ok,
                "Integrity check failed: {}",
                integrity.summary
            );

            let det = get_business_detail(c, 1)?;
            assert_eq!(det.business.name, "Aling Maria Sari-Sari");
            // Existing business settings must remain untouched (0, 0)
            assert_eq!(det.settings.low_stock_default, 0);
            assert_eq!(det.settings.low_stock_kilo_default, 0);

            let cash = det.accounts.iter().find(|a| a.name == "Cash").unwrap();
            let gcash = det.accounts.iter().find(|a| a.name == "GCash").unwrap();
            assert_eq!(cash.balance_centavos, 1_741_500);
            assert_eq!(gcash.balance_centavos, 610_000);

            let inv = get_inventory_overview(c, det.business.id, None, None, false)?;
            let sardines = inv
                .products
                .iter()
                .find(|p| p.name == "Sardines Can")
                .unwrap();
            let coffee = inv
                .products
                .iter()
                .find(|p| p.name == "3-in-1 Coffee")
                .unwrap();
            assert_eq!(sardines.sell_mode, "piece");
            assert_eq!(sardines.stock_qty, 35);
            assert_eq!(coffee.sell_mode, "piece");
            assert_eq!(coffee.stock_qty, 36);

            let pending = list_pending_payments(c, det.business.id)?;
            assert_eq!(pending.customers.len(), 1);
            assert_eq!(pending.customers[0].customer_name, "Mang Jose");
            assert_eq!(pending.total_owed_centavos, 10_000);

            Ok((
                det.business.id,
                cash.id,
                gcash.id,
                pending.customers[0].sales[0].sale_id,
            ))
        })
        .unwrap();

    // Perform further v1.3.0 operations on the restored v1.1.0 database
    db.with_conn(|c| {
        // 1. Collect remaining utang from Mang Jose
        collect_credit_payment(
            c,
            CollectCreditInput {
                business_id: bid,
                sale_id: utang_sale_id,
                account_id: cash_id,
                amount_centavos: 10_000,
                note: Some("Final payment in v1.3.0".into()),
                local_date: None,
            },
        )?;
        let pending_after = list_pending_payments(c, bid)?;
        assert!(pending_after.customers.is_empty());

        // 2. Add a new kilo product, stock in 10 kg, sell 0.350 kg
        let pork = create_product(
            c,
            CreateProductInput {
                business_id: bid,
                name: "Pork Belly".into(),
                default_price_centavos: 32_000,
                sku: None,
                category_name: Some("Meat".into()),
                unit: Some("kg".into()),
                sell_mode: Some("kilo".into()),
                low_stock_threshold: Some(2000),
                notes: None,
            },
        )?;
        record_stock_in(
            c,
            RecordStockInInput {
                business_id: bid,
                account_id: Some(cash_id),
                lines: vec![StockInLineInput {
                    product_id: pork.id,
                    qty: 10_000,
                    line_amount_centavos: 260_000,
                }],
                shipping_centavos: Some(0),
                supplier_note: None,
                local_date: None,
                is_opening: Some(false),
            },
        )?;
        let sale = record_sale(
            c,
            RecordSaleInput {
                business_id: bid,
                items: vec![NewSaleItemInput {
                    product_id: pork.id,
                    qty: 350,
                    unit_price_centavos: 32_000,
                    line_total_centavos: None,
                    entered_by_amount: Some(false),
                }],
                discount_centavos: Some(0),
                payments: vec![NewSalePaymentInput {
                    account_id: gcash_id,
                    amount_centavos: 11_200,
                }],
                change_account_id: None,
                note: None,
                local_date: None,
                is_credit: Some(false),
                customer_name: None,
                due_date: None,
            },
        )?;
        assert_eq!(sale.total_centavos, 11_200);
        assert_eq!(find_product(c, bid, pork.id)?.unwrap().stock_qty, 9_650);

        let integrity = backup::run_integrity_check(c)?;
        assert!(
            integrity.ok,
            "Post-ops integrity check failed: {}",
            integrity.summary
        );
        Ok(())
    })
    .unwrap();
}

#[test]
fn restore_v1_0_0_and_v1_2_0_and_in_place_upgrades() {
    // Test v1.0.0 in-place upgrade + backup restore
    let dir = tempdir().unwrap();
    let v10_path = dir.path().join("v10.sqlite");
    {
        let conn = Connection::open(&v10_path).unwrap();
        conn.execute_batch(include_str!("../migrations/0001_init.sql"))
            .unwrap();
        conn.execute_batch("PRAGMA user_version = 1;").unwrap();
        conn.execute("INSERT INTO businesses (name, status, created_at) VALUES ('V10 Shop', 'active', '2026-01-01T00:00:00Z')", []).unwrap();
        let bid = conn.last_insert_rowid();
        conn.execute("INSERT INTO business_settings (business_id, currency, low_stock_default, receipt_footer) VALUES (?1, 'PHP', 0, '')", params![bid]).unwrap();
        conn.execute("INSERT INTO products (business_id, name, default_price_centavos, stock_qty, stock_value_centavos) VALUES (?1, 'Soap', 3500, 0, 0)", params![bid]).unwrap();
    }
    // Copy before in-place upgrade so we can test both in-place upgrade AND restore_backup
    let v10_bkp = dir.path().join("v10-backup.sqlite");
    std::fs::copy(&v10_path, &v10_bkp).unwrap();

    let db_upgraded = Database::open_file(&v10_path).unwrap();
    db_upgraded
        .with_conn(|c| {
            let p = find_product(c, 1, 1)?.unwrap();
            assert_eq!(p.sell_mode, "piece");
            let det = get_business_detail(c, 1)?;
            assert_eq!(det.settings.low_stock_default, 0);
            assert_eq!(det.settings.low_stock_kilo_default, 0);
            Ok(())
        })
        .unwrap();

    // Test restore of v1.0.0 backup into a fresh v1.3.0 DB
    let db_fresh = Database::open_file(&dir.path().join("fresh.sqlite")).unwrap();
    backup::restore_backup(&db_fresh, &v10_bkp).unwrap();
    db_fresh
        .with_conn(|c| {
            let p = find_product(c, 1, 1)?.unwrap();
            assert_eq!(p.name, "Soap");
            assert_eq!(p.sell_mode, "piece");
            Ok(())
        })
        .unwrap();

    // Test v1.2.0 in-place upgrade
    let v12_path = dir.path().join("v12.sqlite");
    {
        let conn = Connection::open(&v12_path).unwrap();
        conn.execute_batch(include_str!("../migrations/0001_init.sql"))
            .unwrap();
        conn.execute_batch(include_str!("../migrations/0002_v1_1.sql"))
            .unwrap();
        conn.execute_batch(include_str!("../migrations/0003_v1_2.sql"))
            .unwrap();
        conn.execute_batch("PRAGMA user_version = 3;").unwrap();
        conn.execute("INSERT INTO businesses (name, status, created_at) VALUES ('V12 Shop', 'active', '2026-03-01T00:00:00Z')", []).unwrap();
        let bid = conn.last_insert_rowid();
        conn.execute("INSERT INTO business_settings (business_id, currency, low_stock_default, receipt_footer) VALUES (?1, 'PHP', 3, '')", params![bid]).unwrap();
        conn.execute("INSERT INTO products (business_id, name, default_price_centavos, stock_qty, stock_value_centavos) VALUES (?1, 'Oil', 7500, 0, 0)", params![bid]).unwrap();
    }
    let db12 = Database::open_file(&v12_path).unwrap();
    db12.with_conn(|c| {
        let p = find_product(c, 1, 1)?.unwrap();
        assert_eq!(p.sell_mode, "piece");
        let det = get_business_detail(c, 1)?;
        assert_eq!(det.settings.low_stock_default, 3);
        assert_eq!(det.settings.low_stock_kilo_default, 0);
        Ok(())
    })
    .unwrap();
}

#[test]
fn kilo_rounding_peso_mode_last_grams_weighted_avg_and_quick_price() {
    // Pure math checks
    assert_eq!(compute_kilo_line_total(350, 32_000), 11_200); // 0.350 kg @ PHP 320/kg = PHP 112.00
    assert_eq!(grams_for_peso_amount(10_000, 5_600).unwrap(), 1_786); // PHP 100 @ PHP 56/kg = 1.786 kg

    let dir = tempdir().unwrap();
    let db = Database::open_file(&dir.path().join("ate-anne.sqlite")).unwrap();
    let (bid, cash, _) = db.with_conn(|c| Ok(make_biz(c, "Palengke Stall"))).unwrap();

    db.with_conn(|c| {
        set_starting_balances(
            c,
            SetStartingBalancesInput {
                business_id: bid,
                entries: vec![StartingBalanceEntry {
                    account_id: cash,
                    amount_centavos: 1_000_000,
                }],
                local_date: None,
            },
        )?;

        let pork = create_product(
            c,
            CreateProductInput {
                business_id: bid,
                name: "Pork Liempo".into(),
                default_price_centavos: 35_000,
                sku: None,
                category_name: Some("Meat".into()),
                unit: Some("kg".into()),
                sell_mode: Some("kilo".into()),
                low_stock_threshold: None,
                notes: None,
            },
        )?;
        let rice = create_product(
            c,
            CreateProductInput {
                business_id: bid,
                name: "Sinandomeng Rice".into(),
                default_price_centavos: 5_600,
                sku: None,
                category_name: Some("Rice".into()),
                unit: Some("kg".into()),
                sell_mode: Some("kilo".into()),
                low_stock_threshold: None,
                notes: None,
            },
        )?;

        // Weighted average across varying purchase prices: 10 kg @ 3,000 + 10 kg @ 3,400 -> avg 320/kg
        record_stock_in(
            c,
            RecordStockInInput {
                business_id: bid,
                account_id: Some(cash),
                lines: vec![
                    StockInLineInput {
                        product_id: pork.id,
                        qty: 10_000,
                        line_amount_centavos: 300_000,
                    },
                    StockInLineInput {
                        product_id: rice.id,
                        qty: 5_000,
                        line_amount_centavos: 220_000,
                    },
                ],
                shipping_centavos: Some(0),
                supplier_note: None,
                local_date: None,
                is_opening: Some(false),
            },
        )?;
        record_stock_in(
            c,
            RecordStockInInput {
                business_id: bid,
                account_id: Some(cash),
                lines: vec![StockInLineInput {
                    product_id: pork.id,
                    qty: 10_000,
                    line_amount_centavos: 340_000,
                }],
                shipping_centavos: Some(0),
                supplier_note: None,
                local_date: None,
                is_opening: Some(false),
            },
        )?;
        let pork_loaded = find_product(c, bid, pork.id)?.unwrap();
        assert_eq!(pork_loaded.stock_qty, 20_000);
        assert_eq!(pork_loaded.avg_cost_centavos, 32_000); // PHP 320.00 / kg

        // Cannot switch sell_mode once product has history
        let switch_err = update_product(
            c,
            UpdateProductInput {
                business_id: bid,
                product_id: pork.id,
                name: "Pork Liempo".into(),
                default_price_centavos: 35_000,
                sku: None,
                category_name: Some("Meat".into()),
                unit: None,
                sell_mode: Some("piece".into()),
                low_stock_threshold: None,
                notes: None,
            },
        );
        assert!(switch_err.is_err());

        // Sell rice by peso amount: PHP 100 @ PHP 56/kg -> 1.786 kg, exact PHP 100 charged!
        let grams = grams_for_peso_amount(10_000, 5_600)?;
        assert_eq!(grams, 1_786);
        let s1 = record_sale(
            c,
            RecordSaleInput {
                business_id: bid,
                items: vec![NewSaleItemInput {
                    product_id: rice.id,
                    qty: grams,
                    unit_price_centavos: 5_600,
                    line_total_centavos: Some(10_000),
                    entered_by_amount: Some(true),
                }],
                discount_centavos: Some(0),
                payments: vec![NewSalePaymentInput {
                    account_id: cash,
                    amount_centavos: 10_000,
                }],
                change_account_id: None,
                note: None,
                local_date: None,
                is_credit: Some(false),
                customer_name: None,
                due_date: None,
            },
        )?;
        assert_eq!(s1.total_centavos, 10_000);
        assert_eq!(s1.items[0].qty, 1_786);
        assert!(s1.items[0].entered_by_amount);
        assert!(s1.receipt_text.contains("1.786 kg"));

        // Quick price change affects ONLY future sales; past sale & stock value untouched
        let rice_before = find_product(c, bid, rice.id)?.unwrap();
        let rice_updated = update_product_price(c, bid, rice.id, 6_000)?;
        assert_eq!(rice_updated.default_price_centavos, 6_000);
        assert_eq!(rice_updated.stock_qty, rice_before.stock_qty);
        assert_eq!(
            rice_updated.stock_value_centavos,
            rice_before.stock_value_centavos
        );
        assert_eq!(get_sale_detail(c, bid, s1.id)?.total_centavos, 10_000);

        // Sell the last remaining grams of rice -> stock_value_centavos clears to exact 0
        let rem_grams = rice_updated.stock_qty;
        record_sale(
            c,
            RecordSaleInput {
                business_id: bid,
                items: vec![NewSaleItemInput {
                    product_id: rice.id,
                    qty: rem_grams,
                    unit_price_centavos: 6_000,
                    line_total_centavos: None,
                    entered_by_amount: Some(false),
                }],
                discount_centavos: Some(0),
                payments: vec![NewSalePaymentInput {
                    account_id: cash,
                    amount_centavos: compute_kilo_line_total(rem_grams, 6_000),
                }],
                change_account_id: None,
                note: None,
                local_date: None,
                is_credit: Some(false),
                customer_name: None,
                due_date: None,
            },
        )?;
        let rice_empty = find_product(c, bid, rice.id)?.unwrap();
        assert_eq!(rice_empty.stock_qty, 0);
        assert_eq!(rice_empty.stock_value_centavos, 0);
        Ok(())
    })
    .unwrap();
}

#[test]
fn kilo_spoilage_void_and_corrections_preserve_exact_amount_and_noop() {
    let dir = tempdir().unwrap();
    let db = Database::open_file(&dir.path().join("ate-anne.sqlite")).unwrap();
    let (bid, cash, gcash) = db.with_conn(|c| Ok(make_biz(c, "Meat & Rice"))).unwrap();

    db.with_conn(|c| {
        set_starting_balances(
            c,
            SetStartingBalancesInput {
                business_id: bid,
                entries: vec![StartingBalanceEntry {
                    account_id: cash,
                    amount_centavos: 500_000,
                }],
                local_date: None,
            },
        )?;
        let rice = create_product(
            c,
            CreateProductInput {
                business_id: bid,
                name: "Rice".into(),
                default_price_centavos: 5_600,
                sku: None,
                category_name: None,
                unit: Some("kg".into()),
                sell_mode: Some("kilo".into()),
                low_stock_threshold: None,
                notes: None,
            },
        )?;
        record_stock_in(
            c,
            RecordStockInInput {
                business_id: bid,
                account_id: Some(cash),
                lines: vec![StockInLineInput {
                    product_id: rice.id,
                    qty: 10_000,
                    line_amount_centavos: 400_000,
                }],
                shipping_centavos: Some(0),
                supplier_note: None,
                local_date: None,
                is_opening: Some(false),
            },
        )?;

        // Spoilage 1: by lost weight (0.250 kg trimmed/bones -> cost 10,000 centavos)
        let after_spoil1 = record_damaged_lost(
            c,
            DamagedLostInput {
                business_id: bid,
                product_id: rice.id,
                qty: 250,
                actual_qty: None,
                reason: "Trimmed / bones".into(),
                local_date: None,
            },
        )?;
        assert_eq!(after_spoil1.product.stock_qty, 9_750);

        // Spoilage 2: by actual weighed amount (9.100 kg on hand -> 0.650 kg dried out)
        let after_spoil2 = record_damaged_lost(
            c,
            DamagedLostInput {
                business_id: bid,
                product_id: rice.id,
                qty: 0,
                actual_qty: Some(9_100),
                reason: "Dried out / weight loss".into(),
                local_date: None,
            },
        )?;
        assert_eq!(after_spoil2.product.stock_qty, 9_100);

        // Both losses must show up in report damaged_lost_centavos (0.900 kg * 40,000 = 36,000)
        let rep = query_report_summary(c, bid, "2000-01-01", "2099-12-31")?;
        assert_eq!(rep.damaged_lost_centavos, 36_000);
        assert_eq!(rep.net_profit_centavos, -36_000);

        // Record a peso-mode kilo sale: PHP 100 = 1.786 kg
        let s = record_sale(
            c,
            RecordSaleInput {
                business_id: bid,
                items: vec![NewSaleItemInput {
                    product_id: rice.id,
                    qty: 1_786,
                    unit_price_centavos: 5_600,
                    line_total_centavos: Some(10_000),
                    entered_by_amount: Some(true),
                }],
                discount_centavos: Some(0),
                payments: vec![NewSalePaymentInput {
                    account_id: gcash,
                    amount_centavos: 10_000,
                }],
                change_account_id: None,
                note: Some("Original".into()),
                local_date: None,
                is_credit: Some(false),
                customer_name: None,
                due_date: None,
            },
        )?;

        // No-op correction must produce ZERO account and stock changes and keep exact PHP 100
        let noop = correct_sale(
            c,
            CorrectSaleInput {
                business_id: bid,
                sale_id: s.id,
                replacement: RecordSaleInput {
                    business_id: bid,
                    items: vec![NewSaleItemInput {
                        product_id: rice.id,
                        qty: 1_786,
                        unit_price_centavos: 5_600,
                        line_total_centavos: Some(10_000),
                        entered_by_amount: Some(true),
                    }],
                    discount_centavos: Some(0),
                    payments: vec![NewSalePaymentInput {
                        account_id: gcash,
                        amount_centavos: 10_000,
                    }],
                    change_account_id: None,
                    note: Some("Updated note".into()),
                    local_date: Some(s.local_date.clone()),
                    is_credit: Some(false),
                    customer_name: None,
                    due_date: None,
                },
                reason: Some("Note fix".into()),
                dry_run: true,
                request_id: None,
            },
        )?;
        assert!(noop.account_changes.is_empty());
        assert!(noop.stock_changes.is_empty());

        // Save the correction and verify exact PHP 100 survived, then void and verify stock restored to 9,100 g
        let saved = correct_sale(
            c,
            CorrectSaleInput {
                business_id: bid,
                sale_id: s.id,
                replacement: RecordSaleInput {
                    business_id: bid,
                    items: vec![NewSaleItemInput {
                        product_id: rice.id,
                        qty: 1_786,
                        unit_price_centavos: 5_600,
                        line_total_centavos: Some(10_000),
                        entered_by_amount: Some(true),
                    }],
                    discount_centavos: Some(0),
                    payments: vec![NewSalePaymentInput {
                        account_id: gcash,
                        amount_centavos: 10_000,
                    }],
                    change_account_id: None,
                    note: Some("Updated note".into()),
                    local_date: Some(s.local_date.clone()),
                    is_credit: Some(false),
                    customer_name: None,
                    due_date: None,
                },
                reason: Some("Note fix".into()),
                dry_run: false,
                request_id: Some("kilo-noop-1".into()),
            },
        )?;
        let repl_id = saved.replacement_id.unwrap();
        let repl_det = get_sale_detail(c, bid, repl_id)?;
        assert_eq!(repl_det.total_centavos, 10_000);
        assert!(repl_det.items[0].entered_by_amount);

        void_sale(c, bid, repl_id, "Cancelled")?;
        assert_eq!(find_product(c, bid, rice.id)?.unwrap().stock_qty, 9_100);
        let gcash_bal = list_accounts(c, bid)?
            .into_iter()
            .find(|a| a.id == gcash)
            .unwrap()
            .balance_centavos;
        assert_eq!(gcash_bal, 0);
        Ok(())
    })
    .unwrap();
}

#[test]
fn old_export_import_low_stock_defaults_and_language() {
    let dir = tempdir().unwrap();
    let db = Database::open_file(&dir.path().join("ate-anne.sqlite")).unwrap();

    // Language defaults to "en", switches to "fil" and back
    db.with_conn(|c| {
        assert_eq!(get_app_language(c)?, "en");
        assert_eq!(set_app_language(c, "fil")?, "fil");
        assert_eq!(get_app_language(c)?, "fil");
        assert_eq!(set_app_language(c, "en")?, "en");
        Ok(())
    })
    .unwrap();

    let (bid, cash, _) = db.with_conn(|c| Ok(make_biz(c, "New Store"))).unwrap();

    // Verify new business low-stock defaults (5 pcs, 1000 g) and dashboard counting
    db.with_conn(|c| {
        let det = get_business_detail(c, bid)?;
        assert_eq!(det.settings.low_stock_default, 5);
        assert_eq!(det.settings.low_stock_kilo_default, 1000);

        let p_pc = create_product(
            c,
            CreateProductInput {
                business_id: bid,
                name: "Soda".into(),
                default_price_centavos: 2000,
                sku: None,
                category_name: None,
                unit: Some("bottle".into()),
                sell_mode: Some("piece".into()),
                low_stock_threshold: None,
                notes: None,
            },
        )?;
        let p_kg = create_product(
            c,
            CreateProductInput {
                business_id: bid,
                name: "Sugar".into(),
                default_price_centavos: 8500,
                sku: None,
                category_name: None,
                unit: Some("kg".into()),
                sell_mode: Some("kilo".into()),
                low_stock_threshold: None,
                notes: None,
            },
        )?;
        // Put 4 pieces of Soda (<= 5 -> low!) and 800 g of Sugar (<= 1000 g -> low!)
        record_stock_in(
            c,
            RecordStockInInput {
                business_id: bid,
                account_id: Some(cash),
                lines: vec![
                    StockInLineInput {
                        product_id: p_pc.id,
                        qty: 4,
                        line_amount_centavos: 4000,
                    },
                    StockInLineInput {
                        product_id: p_kg.id,
                        qty: 800,
                        line_amount_centavos: 5000,
                    },
                ],
                shipping_centavos: Some(0),
                supplier_note: None,
                local_date: None,
                is_opening: Some(true),
            },
        )?;
        let dash = query_dashboard_summary(c, bid, "2026-12-30", "2026-12")?;
        assert_eq!(dash.low_stock_count, 2);
        Ok(())
    })
    .unwrap();

    // Old v1.2.0 JSON product list without sellMode imports cleanly as "piece"
    let old_json = r#"{
        "format": "ate-anne-products",
        "version": 1,
        "exportedAt": "2026-12-30T00:00:00Z",
        "businessName": "Old Shop",
        "products": [
            {
                "name": "Vinegar Bottle",
                "defaultPriceCentavos": 2500,
                "sku": "VIN-1",
                "categoryName": "Condiments",
                "unit": "bottle",
                "lowStockThreshold": 5,
                "notes": null,
                "stockQty": 10,
                "stockValueCentavos": 15000
            }
        ]
    }"#;
    let json_path = dir.path().join("old-export.json");
    std::fs::write(&json_path, old_json).unwrap();

    let preview = db
        .with_conn(|c| preview_import_from_list(c, bid, &json_path))
        .unwrap();
    assert_eq!(preview.businesses[0].products.len(), 1);
    assert_eq!(preview.businesses[0].products[0].sell_mode, "piece");

    let c0 = &preview.businesses[0].products[0];
    let res = import_products(
        &db,
        ImportProductsInput {
            business_id: bid,
            items: vec![ExportedProductItem {
                name: c0.name.clone(),
                default_price_centavos: c0.default_price_centavos,
                sku: c0.sku.clone(),
                category_name: c0.category_name.clone(),
                unit: c0.unit.clone(),
                sell_mode: c0.sell_mode.clone(),
                low_stock_threshold: c0.low_stock_threshold,
                notes: c0.notes.clone(),
                stock_qty: c0.stock_qty,
                stock_value_centavos: c0.stock_value_centavos,
            }],
            include_stock: true,
            skip_duplicates: true,
        },
    )
    .unwrap();
    assert_eq!(res.imported_count, 1);
}
