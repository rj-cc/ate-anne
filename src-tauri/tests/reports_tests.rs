use ate_anne_lib::services::{
    business::{self, CreateBusinessInput},
    finance::{
        self, RecordExpenseInput, RecordOwnerEntryInput, RecordStockInInput, RecordTransferInput,
        StockInLineInput,
    },
    inventory::{self, CreateProductInput, DamagedLostInput, OpeningStockInput},
    reports,
    sales::{self, NewSaleItemInput, NewSalePaymentInput, RecordSaleInput},
};
use ate_anne_lib::storage::connection::Database;
use std::fs;
use std::time::Instant;
use tempfile::tempdir;

fn setup() -> (tempfile::TempDir, Database) {
    let dir = tempdir().unwrap();
    let db = Database::open_file(&dir.path().join("test.sqlite")).unwrap();
    (dir, db)
}

#[test]
fn large_dataset_reports_match_ledger_sums_and_run_fast() {
    let (_dir, db) = setup();
    db.with_conn(|conn| {
        let biz = business::create_business(
            conn,
            CreateBusinessInput {
                name: "Big Sari-Sari".into(),
                currency: None,
                low_stock_default: Some(5),
                low_stock_kilo_default: None,
                receipt_footer: None,
            },
        )?;
        let biz_id = biz.business.id;
        let cash_id = biz.accounts.iter().find(|a| a.name == "Cash").unwrap().id;
        let gcash_id = biz.accounts.iter().find(|a| a.name == "GCash").unwrap().id;

        let p1 = inventory::create_product(
            conn,
            CreateProductInput {
                business_id: biz_id,
                name: "Coffee Pack".into(),
                default_price_centavos: 12000,
                category_name: Some("Drinks".into()),
                sku: None,
                unit: Some("pack".into()),
                sell_mode: None,
                low_stock_threshold: Some(10),
                notes: None,
            },
        )?;
        let p2 = inventory::create_product(
            conn,
            CreateProductInput {
                business_id: biz_id,
                name: "Snack Box".into(),
                default_price_centavos: 8000,
                category_name: Some("Snacks".into()),
                sku: None,
                unit: Some("box".into()),
                sell_mode: None,
                low_stock_threshold: Some(10),
                notes: None,
            },
        )?;

        inventory::set_opening_stock(
            conn,
            OpeningStockInput {
                business_id: biz_id,
                product_id: p1.id,
                qty: 5000,
                total_cost_centavos: 5000 * 7000,
                note: None,
                local_date: Some("2026-12-01".into()),
            },
        )?;
        inventory::set_opening_stock(
            conn,
            OpeningStockInput {
                business_id: biz_id,
                product_id: p2.id,
                qty: 5000,
                total_cost_centavos: 5000 * 4500,
                note: None,
                local_date: Some("2026-12-01".into()),
            },
        )?;

        // Record 1,000 sales (including split payments + sukli + every 20th sale voided)
        for i in 0..1000 {
            let is_split = i % 3 == 0;
            let payments = if is_split {
                vec![
                    NewSalePaymentInput {
                        account_id: gcash_id,
                        amount_centavos: 15000,
                    },
                    NewSalePaymentInput {
                        account_id: cash_id,
                        amount_centavos: 10000,
                    },
                ]
            } else {
                vec![NewSalePaymentInput {
                    account_id: cash_id,
                    amount_centavos: 20000,
                }]
            };
            let sale = sales::record_sale(
                conn,
                RecordSaleInput {
                    is_credit: None,
                    customer_name: None,
                    due_date: None,
                    business_id: biz_id,
                    items: vec![
                        NewSaleItemInput {
                            product_id: p1.id,
                            qty: 1,
                            unit_price_centavos: 12000,
                            line_total_centavos: None,
                            entered_by_amount: None,
                        },
                        NewSaleItemInput {
                            product_id: p2.id,
                            qty: 1,
                            unit_price_centavos: 8000,
                            line_total_centavos: None,
                            entered_by_amount: None,
                        },
                    ],
                    discount_centavos: None,
                    payments,
                    change_account_id: if is_split { Some(cash_id) } else { None },
                    note: None,
                    local_date: Some("2026-12-29".into()),
                },
            )?;

            if i % 20 == 0 {
                sales::void_sale(conn, biz_id, sale.id, "Test void")?;
            }
        }

        finance::record_expense(
            conn,
            RecordExpenseInput {
                business_id: biz_id,
                category: "Rent".into(),
                description: Some("Monthly rent".into()),
                amount_centavos: 500000,
                account_id: cash_id,
                local_date: Some("2026-12-29".into()),
            },
        )?;
        inventory::record_damaged_lost(
            conn,
            DamagedLostInput {
                business_id: biz_id,
                product_id: p1.id,
                qty: 2,
                actual_qty: None,
                reason: "Damaged".into(),
                local_date: Some("2026-12-29".into()),
            },
        )?;
        finance::record_stock_in(
            conn,
            RecordStockInInput {
                is_opening: None,
                business_id: biz_id,
                account_id: Some(cash_id),
                shipping_centavos: Some(5000),
                supplier_note: Some("Supplier A".into()),
                local_date: Some("2026-12-29".into()),
                lines: vec![StockInLineInput {
                    product_id: p2.id,
                    qty: 10,
                    line_amount_centavos: 45000,
                }],
            },
        )?;
        finance::record_transfer(
            conn,
            RecordTransferInput {
                business_id: biz_id,
                from_account_id: gcash_id,
                to_account_id: cash_id,
                amount_centavos: 100000,
                fee_centavos: Some(1500),
                note: Some("Cash out".into()),
                local_date: Some("2026-12-29".into()),
            },
        )?;
        finance::record_owner_entry(
            conn,
            RecordOwnerEntryInput {
                business_id: biz_id,
                direction: "withdrawal".into(),
                account_id: cash_id,
                amount_centavos: 200000,
                tag: Some("Wedding".into()),
                note: None,
                local_date: Some("2026-12-29".into()),
            },
        )?;

        let t0 = Instant::now();
        let rep = reports::get_report_summary(conn, biz_id, "2026-12-01", "2026-12-31")?;
        let elapsed = t0.elapsed();
        assert!(
            elapsed.as_millis() < 2000,
            "Report took too long: {elapsed:?}"
        );

        assert_eq!(rep.sales_count, 950);
        assert_eq!(rep.sales_total_centavos, 950 * 20000);
        assert_eq!(rep.cogs_centavos, 950 * 11500);
        assert_eq!(rep.gross_profit_centavos, 950 * 8500);
        assert_eq!(rep.expenses_centavos, 501500);
        assert_eq!(rep.damaged_lost_centavos, 14000);
        assert_eq!(
            rep.net_profit_centavos,
            rep.gross_profit_centavos - 501500 - 14000
        );
        assert_eq!(rep.stock_buys_centavos, 50000);
        assert_eq!(rep.owner_withdrawals_centavos, 200000);
        assert_eq!(rep.transfers_total_centavos, 100000);
        assert_eq!(rep.transfer_fees_centavos, 1500);

        // Sum of payment method net amounts MUST equal total posted sales
        let pm_sum: i64 = rep
            .sales_by_payment_method
            .iter()
            .map(|p| p.net_centavos)
            .sum();
        assert_eq!(pm_sum, rep.sales_total_centavos);

        // Dashboard summary matches too
        let dash = reports::get_dashboard_summary(conn, biz_id, Some("2026-12-29"))?;
        assert_eq!(dash.today_sales_centavos, 950 * 20000);
        assert_eq!(dash.month_net_profit_centavos, rep.net_profit_centavos);
        assert!(dash.backup_overdue);

        Ok(())
    })
    .unwrap();
}

#[test]
fn csv_export_has_utf8_bom_escaping_and_business_isolation() {
    let (dir, db) = setup();
    db.with_conn(|conn| {
        let biz1 = business::create_business(
            conn,
            CreateBusinessInput {
                name: "Kanto Mart".into(),
                currency: None,
                low_stock_default: None,
                low_stock_kilo_default: None,
                receipt_footer: None,
            },
        )?;
        let biz2 = business::create_business(
            conn,
            CreateBusinessInput {
                name: "Other Shop".into(),
                currency: None,
                low_stock_default: None,
                low_stock_kilo_default: None,
                receipt_footer: None,
            },
        )?;

        inventory::create_product(
            conn,
            CreateProductInput {
                business_id: biz1.business.id,
                name: "Coffee, \"Special\" Blend".into(),
                default_price_centavos: 12550,
                category_name: Some("Drinks".into()),
                sku: None,
                unit: None,
                sell_mode: None,
                low_stock_threshold: None,
                notes: None,
            },
        )?;
        inventory::create_product(
            conn,
            CreateProductInput {
                business_id: biz2.business.id,
                name: "Secret Other Biz Item".into(),
                default_price_centavos: 99900,
                category_name: None,
                sku: None,
                unit: None,
                sell_mode: None,
                low_stock_threshold: None,
                notes: None,
            },
        )?;

        let res = reports::export_business_csv(
            conn,
            dir.path(),
            biz1.business.id,
            "products",
            None,
            None,
        )?;
        assert_eq!(res.row_count, 1);

        let raw_bytes = fs::read(&res.file_path).unwrap();
        assert!(
            raw_bytes.starts_with(&[0xEF, 0xBB, 0xBF]),
            "CSV must start with UTF-8 BOM"
        );
        assert!(res.csv_text.contains("\"Coffee, \"\"Special\"\" Blend\""));
        assert!(!res.csv_text.contains("Secret Other Biz Item"));
        Ok(())
    })
    .unwrap();
}
