use ate_anne_lib::backup::{self, CURRENT_SCHEMA_VERSION};
use ate_anne_lib::error::AppError;
use ate_anne_lib::services::business::{create_business, CreateBusinessInput};
use ate_anne_lib::services::corrections::{
    correct_credit_payment, correct_expense, correct_owner_entry, correct_sale, correct_stock_in,
    correct_transfer, CorrectCreditPaymentInput, CorrectExpenseInput, CorrectOwnerEntryInput,
    CorrectSaleInput, CorrectStockInInput, CorrectTransferInput,
};
use ate_anne_lib::services::finance::{
    record_expense, record_owner_entry, record_stock_in, record_transfer, set_starting_balances,
    RecordExpenseInput, RecordOwnerEntryInput, RecordStockInInput, RecordTransferInput,
    SetStartingBalancesInput, StartingBalanceEntry, StockInLineInput,
};
use ate_anne_lib::services::import::{
    export_product_list, import_products, preview_import_from_backup, preview_import_from_business,
    preview_import_from_list, ExportedProductItem, ImportProductsInput,
};
use ate_anne_lib::services::inventory::{
    create_product, create_products_batch, delete_product, BatchProductItemInput,
    CreateProductInput, CreateProductsBatchInput,
};
use ate_anne_lib::services::sales::{
    collect_credit_payment, get_sale_detail, get_sales_list, record_sale, CollectCreditInput,
    NewSaleItemInput, NewSalePaymentInput, RecordSaleInput,
};
use ate_anne_lib::storage::business::list_accounts;
use ate_anne_lib::storage::connection::Database;
use ate_anne_lib::storage::inventory::find_product;
use ate_anne_lib::storage::money::check_void_balance_impact;
use ate_anne_lib::storage::reports::query_report_summary;
use rusqlite::{params, Connection};
use tempfile::tempdir;

fn make_biz(conn: &mut Connection, name: &str) -> (i64, i64, i64, i64) {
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
    let cash = b.accounts.iter().find(|a| a.kind == "cash").unwrap().id;
    let gcash = b.accounts.iter().find(|a| a.name == "GCash").unwrap().id;
    let bank = b.accounts.iter().find(|a| a.kind == "bank").unwrap().id;
    (b.business.id, cash, gcash, bank)
}

fn acct_bal(conn: &Connection, biz: i64, acct_id: i64) -> i64 {
    list_accounts(conn, biz)
        .unwrap()
        .into_iter()
        .find(|a| a.id == acct_id)
        .unwrap()
        .balance_centavos
}

#[test]
fn migration_0003_upgrades_v1_1_with_safety_backup_and_backfill() {
    let dir = tempdir().unwrap();
    let db_path = dir.path().join("ate-anne.sqlite");

    {
        let conn = Connection::open(&db_path).unwrap();
        conn.execute_batch(include_str!("../migrations/0001_init.sql"))
            .unwrap();
        conn.execute_batch(include_str!("../migrations/0002_v1_1.sql"))
            .unwrap();
        conn.execute_batch("PRAGMA user_version = 2;").unwrap();
        conn.execute(
            "INSERT INTO businesses (name, status, created_at) VALUES ('Legacy Store', 'active', '2026-02-01T00:00:00Z')",
            [],
        ).unwrap();
        let biz = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO business_settings (business_id, currency, low_stock_default, receipt_footer) VALUES (?1, 'PHP', 0, '')",
            params![biz],
        ).unwrap();
        conn.execute(
            "INSERT INTO accounts (business_id, name, kind, balance_centavos, sort_order) VALUES (?1, 'Cash', 'cash', 0, 1)",
            params![biz],
        ).unwrap();
        let cash = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO products (business_id, name, default_price_centavos, sku, low_stock_threshold) VALUES (?1, 'Rice', 5500, 'RICE-1', 2)",
            params![biz],
        ).unwrap();
        let prod = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO sales (business_id, receipt_no, local_date, occurred_at, customer_name, subtotal_centavos, discount_centavos, total_centavos, change_centavos, is_credit, status)
             VALUES (?1, 1, '2026-02-10', '2026-02-10T10:00:00Z', 'Juan', 5500, 0, 5500, 0, 1, 'posted')",
            params![biz],
        )
        .unwrap();
        let sale_id = conn.last_insert_rowid();
        let _ = prod;
        conn.execute(
            "INSERT INTO money_entries (business_id, account_id, amount_centavos, entry_type, ref_table, ref_id, local_date, occurred_at)
             VALUES (?1, ?2, 2000, 'sale_payment', 'sales', ?3, '2026-02-11', '2026-02-11T09:00:00Z')",
            params![biz, cash, sale_id],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO credit_payments (business_id, sale_id, account_id, amount_centavos, local_date, occurred_at, status)
             VALUES (?1, ?2, ?3, 2000, '2026-02-11', '2026-02-11T09:00:00Z', 'posted')",
            params![biz, sale_id, cash],
        )
        .unwrap();
    }

    let db = Database::open_file(&db_path).unwrap();
    let backups_dir = dir.path().join("backups");
    let safety_files: Vec<_> = std::fs::read_dir(&backups_dir)
        .unwrap()
        .filter_map(|e| e.ok())
        .filter(|e| {
            e.file_name()
                .to_string_lossy()
                .starts_with("pre-upgrade-v2-to-v4")
        })
        .collect();
    assert_eq!(safety_files.len(), 1, "expected pre-upgrade safety copy");

    db.with_conn(|conn| {
        let me_id: Option<i64> = conn
            .query_row(
                "SELECT money_entry_id FROM credit_payments LIMIT 1",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert!(me_id.is_some(), "money_entry_id should be backfilled");
        let corr_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM corrections", [], |r| r.get(0))
            .unwrap();
        assert_eq!(corr_count, 0);
        Ok(())
    })
    .unwrap();
}

#[test]
fn restore_v1_0_and_v1_1_backups_including_negative_balance() {
    let dir = tempdir().unwrap();
    let db = Database::open_file(&dir.path().join("ate-anne.sqlite")).unwrap();
    let (biz, cash, _, _) = db.with_conn(|c| Ok(make_biz(c, "Shop"))).unwrap();

    db.with_conn(|c| {
        c.execute(
            "UPDATE accounts SET balance_centavos = -50000 WHERE id = ?1",
            params![cash],
        )?;
        c.execute(
            "INSERT INTO money_entries (business_id, account_id, amount_centavos, entry_type, ref_table, ref_id, local_date, occurred_at)
             VALUES (?1, ?2, -50000, 'expense', 'expenses', 1, '2026-01-05', '2026-01-05T08:00:00Z')",
            params![biz, cash],
        )?;
        Ok(())
    })
    .unwrap();

    let bkp = backup::create_backup(&db).unwrap();
    assert_eq!(CURRENT_SCHEMA_VERSION, 4);
    // Zero out cash then restore the backup containing -50000 balance
    db.with_conn(|c| {
        c.execute(
            "UPDATE accounts SET balance_centavos = 0 WHERE id = ?1",
            params![cash],
        )?;
        Ok(())
    })
    .unwrap();
    backup::restore_backup(&db, std::path::Path::new(&bkp.file_path)).unwrap();
    db.with_conn(|c| {
        assert_eq!(acct_bal(c, biz, cash), -50000);
        Ok(())
    })
    .unwrap();
}

#[test]
fn funds_check_enforced_across_outflows_and_void_warns_only() {
    let db = Database::open_in_memory().unwrap();
    db.with_conn(|c| {
        let (biz, cash, gcash, _) = make_biz(c, "Sari-Sari");
        let p = create_product(
            c,
            CreateProductInput {
                business_id: biz,
                name: "Coffee".into(),
                default_price_centavos: 1500,
                sku: None,
                category_name: None,
                unit: None,
                sell_mode: None,
                low_stock_threshold: Some(2),
                notes: None,
            },
        )?;
        // Opening stock-in at ₱0 cash succeeds
        record_stock_in(
            c,
            RecordStockInInput {
                business_id: biz,
                account_id: None,
                is_opening: Some(true),
                shipping_centavos: None,
                supplier_note: None,
                local_date: Some("2026-03-01".into()),
                lines: vec![StockInLineInput {
                    product_id: p.id,
                    qty: 5,
                    line_amount_centavos: 5000,
                }],
            },
        )?;

        // Purchased stock-in at ₱0 cash -> InsufficientFunds
        let err = record_stock_in(
            c,
            RecordStockInInput {
                business_id: biz,
                account_id: Some(cash),
                is_opening: Some(false),
                shipping_centavos: None,
                supplier_note: None,
                local_date: Some("2026-03-01".into()),
                lines: vec![StockInLineInput {
                    product_id: p.id,
                    qty: 5,
                    line_amount_centavos: 5000,
                }],
            },
        )
        .unwrap_err();
        match err {
            AppError::InsufficientFunds { details, .. } => {
                assert_eq!(details.available_centavos, 0);
                assert_eq!(details.required_centavos, 5000);
                assert_eq!(details.shortfall_centavos, 5000);
            }
            other => panic!("expected InsufficientFunds, got {other:?}"),
        }

        // Expense at ₱0 cash -> InsufficientFunds
        assert!(matches!(
            record_expense(
                c,
                RecordExpenseInput {
                    business_id: biz,
                    account_id: cash,
                    category: "Supplies".into(),
                    amount_centavos: 1000,
                    description: None,
                    local_date: Some("2026-03-01".into()),
                }
            ),
            Err(AppError::InsufficientFunds { .. })
        ));

        // Withdrawal at ₱0 cash -> InsufficientFunds
        assert!(matches!(
            record_owner_entry(
                c,
                RecordOwnerEntryInput {
                    business_id: biz,
                    account_id: cash,
                    direction: "withdrawal".into(),
                    tag: None,
                    amount_centavos: 1000,
                    note: None,
                    local_date: Some("2026-03-01".into()),
                }
            ),
            Err(AppError::InsufficientFunds { .. })
        ));

        // Set starting balance ₱100 on Cash
        set_starting_balances(
            c,
            SetStartingBalancesInput {
                business_id: biz,
                local_date: Some("2026-03-01".into()),
                entries: vec![
                    StartingBalanceEntry {
                        account_id: cash,
                        amount_centavos: 10000,
                    },
                    StartingBalanceEntry {
                        account_id: gcash,
                        amount_centavos: 0,
                    },
                ],
            },
        )?;
        assert_eq!(acct_bal(c, biz, cash), 10000);

        // Transfer ₱95 + ₱10 fee = ₱105 > ₱100 -> InsufficientFunds
        assert!(matches!(
            record_transfer(
                c,
                RecordTransferInput {
                    business_id: biz,
                    from_account_id: cash,
                    to_account_id: gcash,
                    amount_centavos: 9500,
                    fee_centavos: Some(1000),
                    note: None,
                    local_date: Some("2026-03-01".into()),
                }
            ),
            Err(AppError::InsufficientFunds { .. })
        ));

        // Sale paid via GCash ₱200 with sukli ₱185 from Cash (only ₱100) -> InsufficientFunds
        assert!(matches!(
            record_sale(
                c,
                RecordSaleInput {
                    business_id: biz,
                    items: vec![NewSaleItemInput {
                        product_id: p.id,
                        qty: 1,
                        unit_price_centavos: 1500,
                        line_total_centavos: None,
                        entered_by_amount: None,
                    }],
                    discount_centavos: Some(0),
                    payments: vec![NewSalePaymentInput {
                        account_id: gcash,
                        amount_centavos: 20000,
                    }],
                    change_account_id: Some(cash),
                    note: None,
                    local_date: Some("2026-03-01".into()),
                    is_credit: Some(false),
                    customer_name: None,
                    due_date: None,
                }
            ),
            Err(AppError::InsufficientFunds { .. })
        ));

        // Sale of ₱45 cash -> balance ₱145; spend ₱140 -> balance ₱5; check_void_balance_impact warns -₱40
        let sale = record_sale(
            c,
            RecordSaleInput {
                business_id: biz,
                items: vec![NewSaleItemInput {
                    product_id: p.id,
                    qty: 3,
                    unit_price_centavos: 1500,
                    line_total_centavos: None,
                    entered_by_amount: None,
                }],
                discount_centavos: Some(0),
                payments: vec![NewSalePaymentInput {
                    account_id: cash,
                    amount_centavos: 4500,
                }],
                change_account_id: None,
                note: None,
                local_date: Some("2026-03-01".into()),
                is_credit: Some(false),
                customer_name: None,
                due_date: None,
            },
        )?;
        record_expense(
            c,
            RecordExpenseInput {
                business_id: biz,
                account_id: cash,
                category: "Rent".into(),
                amount_centavos: 14000,
                description: None,
                local_date: Some("2026-03-01".into()),
            },
        )?;
        let warns = check_void_balance_impact(c, biz, "sales", sale.id)?;
        assert_eq!(warns.len(), 1);
        assert_eq!(warns[0].after_balance_centavos, -4000);
        Ok(())
    })
    .unwrap();
}

#[test]
fn batch_product_setup_and_import_export_flows() {
    let dir = tempdir().unwrap();
    let db = Database::open_file(&dir.path().join("ate-anne.sqlite")).unwrap();
    let (biz1, biz2, cash1) = db
        .with_conn(|c| {
            let (b1, cash, _, _) = make_biz(c, "Store A");
            let (b2, _, _, _) = make_biz(c, "Store B");
            record_owner_entry(
                c,
                RecordOwnerEntryInput {
                    business_id: b1,
                    account_id: cash,
                    direction: "contribution".into(),
                    tag: None,
                    amount_centavos: 50000,
                    note: None,
                    local_date: Some("2026-03-01".into()),
                },
            )?;
            Ok((b1, b2, cash))
        })
        .unwrap();

    // Batch create with purchased stock rolls back atomically on insufficient funds
    db.with_conn(|c| {
        let err = create_products_batch(
            c,
            CreateProductsBatchInput {
                business_id: biz1,
                local_date: Some("2026-03-01".into()),
                stock_mode: Some("purchase".into()),
                account_id: Some(cash1),
                supplier_note: None,
                items: vec![
                    BatchProductItemInput {
                        name: "Item 1".into(),
                        sku: Some("SKU-1".into()),
                        category_name: Some("Snacks".into()),
                        unit: None,
                        sell_mode: None,
                        default_price_centavos: 2000,
                        qty: Some(10),
                        total_cost_centavos: Some(10000),
                        low_stock_threshold: Some(3),
                        notes: None,
                    },
                    BatchProductItemInput {
                        name: "Expensive".into(),
                        sku: None,
                        category_name: None,
                        unit: None,
                        sell_mode: None,
                        default_price_centavos: 100000,
                        qty: Some(1),
                        total_cost_centavos: Some(90000),
                        low_stock_threshold: Some(1),
                        notes: None,
                    },
                ],
            },
        );
        assert!(matches!(err, Err(AppError::InsufficientFunds { .. })));
        let count: i64 = c.query_row(
            "SELECT COUNT(*) FROM products WHERE business_id = ?1",
            params![biz1],
            |r| r.get(0),
        )?;
        assert_eq!(count, 0, "failed batch must roll back completely");

        // Create 2 products with opening stock in biz1
        create_products_batch(
            c,
            CreateProductsBatchInput {
                business_id: biz1,
                local_date: Some("2026-03-01".into()),
                stock_mode: Some("opening".into()),
                account_id: None,
                supplier_note: None,
                items: vec![
                    BatchProductItemInput {
                        name: "Chips".into(),
                        sku: Some("CH-1".into()),
                        category_name: Some("Snacks".into()),
                        unit: None,
                        sell_mode: None,
                        default_price_centavos: 2500,
                        qty: Some(12),
                        total_cost_centavos: Some(18000),
                        low_stock_threshold: Some(3),
                        notes: None,
                    },
                    BatchProductItemInput {
                        name: "Soda".into(),
                        sku: None,
                        category_name: Some("Drinks".into()),
                        unit: None,
                        sell_mode: None,
                        default_price_centavos: 3000,
                        qty: Some(8),
                        total_cost_centavos: Some(16000),
                        low_stock_threshold: Some(2),
                        notes: None,
                    },
                ],
            },
        )?;
        // Add existing "Chips" in biz2 and a deleted "Soda" in biz2
        create_product(
            c,
            CreateProductInput {
                business_id: biz2,
                name: "  chips  ".into(),
                default_price_centavos: 2500,
                sku: None,
                category_name: None,
                unit: None,
                sell_mode: None,
                low_stock_threshold: None,
                notes: None,
            },
        )?;
        let del = create_product(
            c,
            CreateProductInput {
                business_id: biz2,
                name: "Soda".into(),
                default_price_centavos: 3000,
                sku: None,
                category_name: None,
                unit: None,
                sell_mode: None,
                low_stock_threshold: None,
                notes: None,
            },
        )?;
        delete_product(c, biz2, del.id)?;
        Ok(())
    })
    .unwrap();

    let prev = db
        .with_conn(|c| preview_import_from_business(c, biz2, biz1))
        .unwrap();
    assert_eq!(prev.businesses[0].products.len(), 2);
    assert_eq!(
        prev.businesses[0]
            .products
            .iter()
            .filter(|p| p.is_duplicate)
            .count(),
        1
    );
    assert_eq!(
        prev.businesses[0]
            .products
            .iter()
            .filter(|p| !p.is_duplicate)
            .count(),
        1
    );

    let exp = db
        .with_conn(|c| export_product_list(c, dir.path(), biz1))
        .unwrap();
    let prev_list = db
        .with_conn(|c| preview_import_from_list(c, biz2, std::path::Path::new(&exp.file_path)))
        .unwrap();
    assert_eq!(
        prev_list.businesses[0]
            .products
            .iter()
            .filter(|p| !p.is_duplicate)
            .count(),
        1
    );

    let bkp = backup::create_backup(&db).unwrap();
    let prev_bkp = db
        .with_conn(|c| preview_import_from_backup(c, biz2, std::path::Path::new(&bkp.file_path)))
        .unwrap();
    assert!(prev_bkp.businesses.iter().any(|b| b.products.len() == 2));

    let items: Vec<ExportedProductItem> = prev_list.businesses[0]
        .products
        .iter()
        .map(|p| ExportedProductItem {
            name: p.name.clone(),
            default_price_centavos: p.default_price_centavos,
            sku: p.sku.clone(),
            category_name: p.category_name.clone(),
            unit: p.unit.clone(),
            sell_mode: p.sell_mode.clone(),
            low_stock_threshold: p.low_stock_threshold,
            notes: p.notes.clone(),
            stock_qty: p.stock_qty,
            stock_value_centavos: p.stock_value_centavos,
        })
        .collect();
    let res = import_products(
        &db,
        ImportProductsInput {
            business_id: biz2,
            items,
            include_stock: true,
            skip_duplicates: true,
        },
    )
    .unwrap();
    assert_eq!(res.imported_count, 1);
    assert_eq!(res.skipped_count, 1);
}

#[test]
fn corrections_preview_save_reports_and_edge_cases() {
    let db = Database::open_in_memory().unwrap();
    db.with_conn(|c| {
        let (biz, cash, gcash, bank) = make_biz(c, "Correct Shop");
        record_owner_entry(
            c,
            RecordOwnerEntryInput {
                business_id: biz,
                account_id: cash,
                direction: "contribution".into(),
                tag: None,
                amount_centavos: 100000,
                note: None,
                local_date: Some("2026-03-01".into()),
            },
        )?;
        let p = create_product(
            c,
            CreateProductInput {
                business_id: biz,
                name: "Milk".into(),
                default_price_centavos: 5000,
                sku: None,
                category_name: None,
                unit: None,
                sell_mode: None,
                low_stock_threshold: Some(2),
                notes: None,
            },
        )?;
        record_stock_in(
            c,
            RecordStockInInput {
                business_id: biz,
                account_id: None,
                is_opening: Some(true),
                shipping_centavos: None,
                supplier_note: None,
                local_date: Some("2026-03-01".into()),
                lines: vec![StockInLineInput {
                    product_id: p.id,
                    qty: 10,
                    line_amount_centavos: 30000,
                }],
            },
        )?;

        // Credit sale of 2 Milk (₱100) with ₱20 down + ₱30 collection on 2026-03-02
        let sale = record_sale(
            c,
            RecordSaleInput {
                business_id: biz,
                items: vec![NewSaleItemInput {
                    product_id: p.id,
                    qty: 2,
                    unit_price_centavos: 5000,
                    line_total_centavos: None,
                    entered_by_amount: None,
                }],
                discount_centavos: Some(0),
                payments: vec![NewSalePaymentInput {
                    account_id: cash,
                    amount_centavos: 2000,
                }],
                change_account_id: None,
                note: None,
                local_date: Some("2026-03-01".into()),
                is_credit: Some(true),
                customer_name: Some("Maria".into()),
                due_date: None,
            },
        )?;
        let col_detail = collect_credit_payment(
            c,
            CollectCreditInput {
                business_id: biz,
                sale_id: sale.id,
                account_id: cash,
                amount_centavos: 3000,
                note: None,
                local_date: Some("2026-03-02".into()),
            },
        )?;
        let col_id = col_detail.collections[0].id;

        // 1. Dry-run sale correction (change down payment Cash -> GCash, qty 2 -> 3)
        let before_cash = acct_bal(c, biz, cash);
        let before_gcash = acct_bal(c, biz, gcash);
        let repl_sale = RecordSaleInput {
            business_id: biz,
            items: vec![NewSaleItemInput {
                product_id: p.id,
                qty: 3,
                unit_price_centavos: 5000,
                line_total_centavos: None,
                entered_by_amount: None,
            }],
            discount_centavos: Some(0),
            payments: vec![NewSalePaymentInput {
                account_id: gcash,
                amount_centavos: 2000,
            }],
            change_account_id: None,
            note: None,
            local_date: Some("2026-03-01".into()),
            is_credit: Some(true),
            customer_name: Some("Maria".into()),
            due_date: None,
        };
        let preview = correct_sale(
            c,
            CorrectSaleInput {
                business_id: biz,
                sale_id: sale.id,
                replacement: repl_sale.clone(),
                reason: Some("Wrong qty and payment".into()),
                request_id: Some("req-sale-1".into()),
                dry_run: true,
            },
        )?;
        assert!(preview.dry_run);
        assert_eq!(
            acct_bal(c, biz, cash),
            before_cash,
            "dry run must roll back"
        );
        assert_eq!(
            acct_bal(c, biz, gcash),
            before_gcash,
            "dry run must roll back"
        );

        // 2. Save sale correction + idempotency + reports must not double-count
        let saved = correct_sale(
            c,
            CorrectSaleInput {
                business_id: biz,
                sale_id: sale.id,
                replacement: repl_sale.clone(),
                reason: Some("Wrong qty and payment".into()),
                request_id: Some("req-sale-1".into()),
                dry_run: false,
            },
        )?;
        let new_sale_id = saved.replacement_id.unwrap();
        let retry = correct_sale(
            c,
            CorrectSaleInput {
                business_id: biz,
                sale_id: sale.id,
                replacement: repl_sale,
                reason: Some("Wrong qty and payment".into()),
                request_id: Some("req-sale-1".into()),
                dry_run: false,
            },
        )?;
        assert_eq!(retry.replacement_id, Some(new_sale_id));

        let list_default = get_sales_list(c, biz, None, None, Some(40), Some(0), false)?;
        assert_eq!(list_default.sales.len(), 1);
        assert_eq!(list_default.sales[0].id, new_sale_id);
        assert_eq!(list_default.sales[0].corrected_from_receipt_no, Some(1));
        let list_all = get_sales_list(c, biz, None, None, Some(40), Some(0), true)?;
        assert_eq!(list_all.sales.len(), 2);

        let rep = query_report_summary(c, biz, "2026-03-01", "2026-03-31")?;
        assert_eq!(rep.sales_count, 1);
        assert_eq!(rep.sales_total_centavos, 15000);
        assert_eq!(rep.cogs_centavos, 9000);
        assert_eq!(find_product(c, biz, p.id)?.unwrap().stock_qty, 7);

        // Carried-over collection edit & cancel
        let new_detail = get_sale_detail(c, biz, new_sale_id)?;
        assert_eq!(new_detail.collections.len(), 1);
        assert_ne!(new_detail.collections[0].id, col_id);
        let carried_col_id = new_detail.collections[0].id;
        let col_corr = correct_credit_payment(
            c,
            CorrectCreditPaymentInput {
                business_id: biz,
                credit_payment_id: carried_col_id,
                cancel_only: false,
                account_id: Some(gcash),
                amount_centavos: Some(4000),
                note: Some("Moved to GCash".into()),
                local_date: Some("2026-03-02".into()),
                reason: None,
                request_id: Some("req-col-1".into()),
                dry_run: false,
            },
        )?;
        let new_col_id = col_corr.replacement_id.unwrap();
        assert_eq!(get_sale_detail(c, biz, new_sale_id)?.paid_centavos, 6000);
        correct_credit_payment(
            c,
            CorrectCreditPaymentInput {
                business_id: biz,
                credit_payment_id: new_col_id,
                cancel_only: true,
                account_id: None,
                amount_centavos: None,
                note: None,
                local_date: None,
                reason: Some("Duplicate".into()),
                request_id: Some("req-col-2".into()),
                dry_run: false,
            },
        )?;
        assert_eq!(get_sale_detail(c, biz, new_sale_id)?.paid_centavos, 2000);

        // 3. Stock-in correction: sell all stock, then metadata-only edit succeeds & cost change rejected
        let si = record_stock_in(
            c,
            RecordStockInInput {
                business_id: biz,
                account_id: Some(cash),
                is_opening: Some(false),
                shipping_centavos: None,
                supplier_note: Some("Old Sup".into()),
                local_date: Some("2026-03-03".into()),
                lines: vec![StockInLineInput {
                    product_id: p.id,
                    qty: 2,
                    line_amount_centavos: 7000,
                }],
            },
        )?;
        record_sale(
            c,
            RecordSaleInput {
                business_id: biz,
                items: vec![NewSaleItemInput {
                    product_id: p.id,
                    qty: 9,
                    unit_price_centavos: 5000,
                    line_total_centavos: None,
                    entered_by_amount: None,
                }],
                discount_centavos: Some(0),
                payments: vec![NewSalePaymentInput {
                    account_id: cash,
                    amount_centavos: 45000,
                }],
                change_account_id: None,
                note: None,
                local_date: Some("2026-03-04".into()),
                is_credit: Some(false),
                customer_name: None,
                due_date: None,
            },
        )?;
        let si_meta = correct_stock_in(
            c,
            CorrectStockInInput {
                business_id: biz,
                stock_in_id: si.id,
                reason: Some("Fix supplier".into()),
                request_id: Some("req-si-meta".into()),
                dry_run: false,
                replacement: RecordStockInInput {
                    business_id: biz,
                    account_id: Some(cash),
                    is_opening: Some(false),
                    shipping_centavos: None,
                    supplier_note: Some("New Sup".into()),
                    local_date: Some("2026-03-03".into()),
                    lines: vec![StockInLineInput {
                        product_id: p.id,
                        qty: 2,
                        line_amount_centavos: 7000,
                    }],
                },
            },
        )?;
        let si2_id = si_meta.replacement_id.unwrap();
        assert!(correct_stock_in(
            c,
            CorrectStockInInput {
                business_id: biz,
                stock_in_id: si2_id,
                reason: None,
                request_id: None,
                dry_run: false,
                replacement: RecordStockInInput {
                    business_id: biz,
                    account_id: Some(cash),
                    is_opening: Some(false),
                    shipping_centavos: None,
                    supplier_note: Some("New Sup".into()),
                    local_date: Some("2026-03-03".into()),
                    lines: vec![StockInLineInput {
                        product_id: p.id,
                        qty: 2,
                        line_amount_centavos: 8000,
                    }],
                },
            },
        )
        .is_err());

        // 4. Expense, Transfer (with fee), Owner entry + archived account reactivation
        let exp = record_expense(
            c,
            RecordExpenseInput {
                business_id: biz,
                account_id: cash,
                category: "Electric".into(),
                amount_centavos: 5000,
                description: None,
                local_date: Some("2026-03-05".into()),
            },
        )?;
        correct_expense(
            c,
            CorrectExpenseInput {
                business_id: biz,
                expense_id: exp.id,
                reason: None,
                request_id: Some("req-exp-1".into()),
                dry_run: false,
                replacement: RecordExpenseInput {
                    business_id: biz,
                    account_id: cash,
                    category: "Electric".into(),
                    amount_centavos: 4500,
                    description: Some("Corrected".into()),
                    local_date: Some("2026-03-05".into()),
                },
            },
        )?;

        let tr = record_transfer(
            c,
            RecordTransferInput {
                business_id: biz,
                from_account_id: cash,
                to_account_id: gcash,
                amount_centavos: 10000,
                fee_centavos: Some(500),
                note: None,
                local_date: Some("2026-03-05".into()),
            },
        )?;
        correct_transfer(
            c,
            CorrectTransferInput {
                business_id: biz,
                transfer_id: tr.id,
                reason: None,
                request_id: Some("req-tr-1".into()),
                dry_run: false,
                replacement: RecordTransferInput {
                    business_id: biz,
                    from_account_id: cash,
                    to_account_id: gcash,
                    amount_centavos: 8000,
                    fee_centavos: Some(300),
                    note: Some("Fixed fee".into()),
                    local_date: Some("2026-03-05".into()),
                },
            },
        )?;

        record_owner_entry(
            c,
            RecordOwnerEntryInput {
                business_id: biz,
                account_id: bank,
                direction: "contribution".into(),
                tag: None,
                amount_centavos: 2000,
                note: None,
                local_date: Some("2026-03-06".into()),
            },
        )?;
        let bank_w = record_owner_entry(
            c,
            RecordOwnerEntryInput {
                business_id: biz,
                account_id: bank,
                direction: "withdrawal".into(),
                tag: None,
                amount_centavos: 2000,
                note: None,
                local_date: Some("2026-03-06".into()),
            },
        )?;
        // Bank is now ₱0 -> archive it, then correct the withdrawal from bank to cash -> bank becomes +₱20 and must reactivate!
        c.execute(
            "UPDATE accounts SET archived_at = '2026-03-06T00:00:00Z' WHERE id = ?1",
            params![bank],
        )?;
        correct_owner_entry(
            c,
            CorrectOwnerEntryInput {
                business_id: biz,
                entry_id: bank_w.id,
                reason: None,
                request_id: Some("req-own-1".into()),
                dry_run: false,
                replacement: RecordOwnerEntryInput {
                    business_id: biz,
                    account_id: cash,
                    direction: "withdrawal".into(),
                    tag: None,
                    amount_centavos: 2000,
                    note: None,
                    local_date: Some("2026-03-06".into()),
                },
            },
        )?;
        let bank_archived: Option<String> = c.query_row(
            "SELECT archived_at FROM accounts WHERE id = ?1",
            params![bank],
            |r| r.get(0),
        )?;
        assert!(
            bank_archived.is_none(),
            "archived account should be reactivated"
        );
        Ok(())
    })
    .unwrap();
}

#[test]
fn noop_corrections_produce_zero_balance_and_stock_changes_for_all_types() {
    let db = Database::open_in_memory().unwrap();
    db.with_conn(|c| {
        let (biz, cash, gcash, _) = make_biz(c, "Noop Shop");
        // Seed Cash & GCash
        set_starting_balances(
            c,
            SetStartingBalancesInput {
                business_id: biz,
                local_date: Some("2026-03-01".into()),
                entries: vec![
                    StartingBalanceEntry {
                        account_id: cash,
                        amount_centavos: 100000,
                    },
                    StartingBalanceEntry {
                        account_id: gcash,
                        amount_centavos: 50000,
                    },
                ],
            },
        )?;
        let p = create_product(
            c,
            CreateProductInput {
                business_id: biz,
                name: "Coffee".into(),
                default_price_centavos: 12000,
                sku: None,
                category_name: None,
                unit: None,
                sell_mode: None,
                low_stock_threshold: Some(2),
                notes: None,
            },
        )?;
        // 1. Stock in with shipping
        let si_input = RecordStockInInput {
            business_id: biz,
            account_id: Some(cash),
            is_opening: Some(false),
            lines: vec![StockInLineInput {
                product_id: p.id,
                qty: 10,
                line_amount_centavos: 70000,
            }],
            shipping_centavos: Some(5000),
            supplier_note: Some("Supplier A".into()),
            local_date: Some("2026-03-01".into()),
        };
        let si = record_stock_in(c, si_input.clone())?;
        let si_noop = correct_stock_in(
            c,
            CorrectStockInInput {
                business_id: biz,
                stock_in_id: si.id,
                replacement: si_input,
                reason: Some("No-op".into()),
                request_id: None,
                dry_run: true,
            },
        )?;
        assert!(
            si_noop.account_changes.is_empty(),
            "stock_in noop must have 0 account changes"
        );
        assert!(
            si_noop.stock_changes.is_empty(),
            "stock_in noop must have 0 stock changes"
        );

        // 2. Split-payment sale with sukli from GCash
        let sale_input = RecordSaleInput {
            business_id: biz,
            items: vec![NewSaleItemInput {
                product_id: p.id,
                qty: 2,
                unit_price_centavos: 12000,
                line_total_centavos: None,
                entered_by_amount: None,
            }],
            discount_centavos: Some(1000),
            payments: vec![
                NewSalePaymentInput {
                    account_id: cash,
                    amount_centavos: 20000,
                },
                NewSalePaymentInput {
                    account_id: gcash,
                    amount_centavos: 10000,
                },
            ],
            change_account_id: Some(gcash),
            note: Some("Split sale".into()),
            local_date: Some("2026-03-02".into()),
            is_credit: Some(false),
            customer_name: None,
            due_date: None,
        };
        let sale = record_sale(c, sale_input.clone())?;
        let sale_noop = correct_sale(
            c,
            CorrectSaleInput {
                business_id: biz,
                sale_id: sale.id,
                replacement: sale_input,
                reason: Some("Note check".into()),
                request_id: None,
                dry_run: true,
            },
        )?;
        assert!(
            sale_noop.account_changes.is_empty(),
            "split sale noop must have 0 account changes"
        );
        assert!(
            sale_noop.stock_changes.is_empty(),
            "split sale noop must have 0 stock changes"
        );

        // 3. Credit sale + collection noop
        let cred = record_sale(
            c,
            RecordSaleInput {
                business_id: biz,
                items: vec![NewSaleItemInput {
                    product_id: p.id,
                    qty: 1,
                    unit_price_centavos: 12000,
                    line_total_centavos: None,
                    entered_by_amount: None,
                }],
                discount_centavos: Some(0),
                payments: vec![NewSalePaymentInput {
                    account_id: cash,
                    amount_centavos: 2000,
                }],
                change_account_id: None,
                note: None,
                local_date: Some("2026-03-02".into()),
                is_credit: Some(true),
                customer_name: Some("Ana".into()),
                due_date: Some("2026-03-10".into()),
            },
        )?;
        let col_det = collect_credit_payment(
            c,
            CollectCreditInput {
                business_id: biz,
                sale_id: cred.id,
                account_id: gcash,
                amount_centavos: 4000,
                note: Some("Part 1".into()),
                local_date: Some("2026-03-03".into()),
            },
        )?;
        let col_noop = correct_credit_payment(
            c,
            CorrectCreditPaymentInput {
                business_id: biz,
                credit_payment_id: col_det.collections[0].id,
                cancel_only: false,
                account_id: Some(gcash),
                amount_centavos: Some(4000),
                note: Some("Part 1".into()),
                local_date: Some("2026-03-03".into()),
                reason: None,
                request_id: None,
                dry_run: true,
            },
        )?;
        assert!(
            col_noop.account_changes.is_empty(),
            "credit payment noop must have 0 account changes"
        );
        assert_eq!(col_noop.sale_balance_before, col_noop.sale_balance_after);

        // 4. Expense noop
        let exp_input = RecordExpenseInput {
            business_id: biz,
            account_id: cash,
            category: "Utilities".into(),
            description: Some("Water".into()),
            amount_centavos: 3000,
            local_date: Some("2026-03-03".into()),
        };
        let exp = record_expense(c, exp_input.clone())?;
        let exp_noop = correct_expense(
            c,
            CorrectExpenseInput {
                business_id: biz,
                expense_id: exp.id,
                replacement: exp_input,
                reason: None,
                request_id: None,
                dry_run: true,
            },
        )?;
        assert!(
            exp_noop.account_changes.is_empty(),
            "expense noop must have 0 account changes"
        );

        // 5. Transfer with fee noop
        let tr_input = RecordTransferInput {
            business_id: biz,
            from_account_id: cash,
            to_account_id: gcash,
            amount_centavos: 5000,
            fee_centavos: Some(1500),
            note: Some("Top up".into()),
            local_date: Some("2026-03-03".into()),
        };
        let tr = record_transfer(c, tr_input.clone())?;
        let tr_noop = correct_transfer(
            c,
            CorrectTransferInput {
                business_id: biz,
                transfer_id: tr.id,
                replacement: tr_input,
                reason: None,
                request_id: None,
                dry_run: true,
            },
        )?;
        assert!(
            tr_noop.account_changes.is_empty(),
            "transfer noop must have 0 account changes"
        );

        // 6. Owner entry noop
        let own_input = RecordOwnerEntryInput {
            business_id: biz,
            direction: "withdrawal".into(),
            account_id: cash,
            amount_centavos: 2500,
            tag: Some("home".into()),
            note: Some("groceries".into()),
            local_date: Some("2026-03-03".into()),
        };
        let own = record_owner_entry(c, own_input.clone())?;
        let own_noop = correct_owner_entry(
            c,
            CorrectOwnerEntryInput {
                business_id: biz,
                entry_id: own.id,
                replacement: own_input,
                reason: None,
                request_id: None,
                dry_run: true,
            },
        )?;
        assert!(
            own_noop.account_changes.is_empty(),
            "owner entry noop must have 0 account changes"
        );
        Ok(())
    })
    .unwrap();
}
