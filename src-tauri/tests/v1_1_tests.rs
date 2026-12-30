use ate_anne_lib::backup;
use ate_anne_lib::services::business::{create_business, CreateBusinessInput};
use ate_anne_lib::services::finance::{self, RecordStockInInput, StockInLineInput};
use ate_anne_lib::services::inventory::{self, create_product, CreateProductInput};
use ate_anne_lib::services::reports;
use ate_anne_lib::services::sales::{
    self, record_sale, void_sale, CollectCreditInput, NewSaleItemInput, NewSalePaymentInput,
    RecordSaleInput,
};
use ate_anne_lib::storage::business::list_accounts;
use ate_anne_lib::storage::connection::Database;
use ate_anne_lib::storage::reports::{query_dashboard_summary, query_report_summary};
use chrono::Local;
use rusqlite::Connection;
use std::path::Path;
use tempfile::tempdir;

struct Env {
    db: Database,
    biz: i64,
    cash: i64,
    bank: i64,
    prod: i64,
}

fn setup() -> Env {
    let db = Database::open_in_memory().unwrap();
    let biz = db
        .with_conn(|c| {
            create_business(
                c,
                CreateBusinessInput {
                    name: "Sari Store".into(),
                    currency: None,
                    low_stock_default: None,
                    low_stock_kilo_default: None,
                    receipt_footer: None,
                },
            )
        })
        .unwrap();
    let cash = biz.accounts.iter().find(|a| a.name == "Cash").unwrap().id;
    let bank = biz.accounts.iter().find(|a| a.kind == "bank").unwrap().id;
    let prod = db
        .with_conn(|c| {
            create_product(
                c,
                CreateProductInput {
                    business_id: biz.business.id,
                    name: "Sardines".into(),
                    default_price_centavos: 3000,
                    sku: None,
                    category_name: None,
                    unit: None,
                    sell_mode: None,
                    low_stock_threshold: None,
                    notes: None,
                },
            )
        })
        .unwrap()
        .id;
    Env {
        db,
        biz: biz.business.id,
        cash,
        bank,
        prod,
    }
}

fn today() -> String {
    Local::now().format("%Y-%m-%d").to_string()
}

fn balance(e: &Env, id: i64) -> i64 {
    e.db.with_conn(|c| list_accounts(c, e.biz))
        .unwrap()
        .iter()
        .find(|a| a.id == id)
        .map(|a| a.balance_centavos)
        .unwrap_or(i64::MIN)
}

fn stock(e: &Env) -> (i64, i64) {
    e.db.with_conn(|c| {
        Ok(c.query_row(
            "SELECT stock_qty, stock_value_centavos FROM products WHERE id = ?1",
            [e.prod],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?)
    })
    .unwrap()
}

fn stock_in(
    e: &Env,
    qty: i64,
    cost: i64,
    opening: bool,
) -> ate_anne_lib::storage::finance::StockInDetail {
    e.db.with_conn(|c| {
        finance::record_stock_in(
            c,
            RecordStockInInput {
                business_id: e.biz,
                account_id: if opening { None } else { Some(e.cash) },
                is_opening: Some(opening),
                lines: vec![StockInLineInput {
                    product_id: e.prod,
                    qty,
                    line_amount_centavos: cost,
                }],
                shipping_centavos: None,
                supplier_note: None,
                local_date: None,
            },
        )
    })
    .unwrap()
}

fn sale(
    e: &Env,
    qty: i64,
    paid: Option<(i64, i64)>,
    date: Option<&str>,
    credit: Option<&str>,
) -> Result<sales_detail::D, String> {
    e.db.with_conn(|c| {
        record_sale(
            c,
            RecordSaleInput {
                business_id: e.biz,
                items: vec![NewSaleItemInput {
                    product_id: e.prod,
                    qty,
                    unit_price_centavos: 3000,
                    line_total_centavos: None,
                    entered_by_amount: None,
                }],
                discount_centavos: None,
                payments: paid
                    .map(|(a, amt)| {
                        vec![NewSalePaymentInput {
                            account_id: a,
                            amount_centavos: amt,
                        }]
                    })
                    .unwrap_or_default(),
                change_account_id: None,
                note: None,
                local_date: date.map(str::to_string),
                is_credit: Some(credit.is_some()),
                customer_name: credit.map(str::to_string),
                due_date: None,
            },
        )
    })
    .map_err(|e| format!("{e:?}"))
}

mod sales_detail {
    pub type D = ate_anne_lib::storage::sales::SaleDetail;
}

#[test]
fn opening_stock_adds_stock_without_deducting_money_and_void_is_safe() {
    let e = setup();
    let cash_before = balance(&e, e.cash);
    let d = stock_in(&e, 10, 20_000, true);
    assert!(d.is_opening);
    assert_eq!(d.account_name, "Opening stock (no payment)");
    assert_eq!(stock(&e), (10, 20_000));
    assert_eq!(balance(&e, e.cash), cash_before);
    let money: i64 =
        e.db.with_conn(|c| {
            Ok(c.query_row(
                "SELECT COUNT(*) FROM money_entries WHERE entry_type = 'stock_in'",
                [],
                |r| r.get(0),
            )?)
        })
        .unwrap();
    assert_eq!(money, 0);
    let t = today();
    let rep =
        e.db.with_conn(|c| query_report_summary(c, e.biz, &t, &t))
            .unwrap();
    assert_eq!(rep.stock_buys_centavos, 0, "opening stock is not spending");

    // Fund Cash so paid stock buy succeeds.
    e.db.with_conn(|c| {
        finance::set_starting_balances(
            c,
            finance::SetStartingBalancesInput {
                business_id: e.biz,
                entries: vec![finance::StartingBalanceEntry {
                    account_id: e.cash,
                    amount_centavos: 50_000,
                }],
                local_date: None,
            },
        )
    })
    .unwrap();
    let cash_before = balance(&e, e.cash);
    // Paid stock buy still deducts.
    stock_in(&e, 10, 30_000, false);
    assert_eq!(balance(&e, e.cash), cash_before - 30_000);
    let rep =
        e.db.with_conn(|c| query_report_summary(c, e.biz, &t, &t))
            .unwrap();
    assert_eq!(rep.stock_buys_centavos, 30_000);

    // Average cost 2500; selling uses it.
    let s = sale(&e, 2, Some((e.cash, 6000)), None, None).unwrap();
    assert_eq!(s.cogs_centavos, 5000);

    e.db.with_conn(|c| finance::void_stock_in(c, e.biz, d.id, "mistake"))
        .unwrap();
    assert_eq!(balance(&e, e.cash), cash_before - 30_000 + 6000);
    assert_eq!(stock(&e).0, 8);
}

#[test]
fn sale_date_can_be_backdated_but_not_future() {
    let e = setup();
    stock_in(&e, 10, 10_000, true);
    let s = sale(&e, 1, Some((e.cash, 3000)), Some("2026-01-05"), None).unwrap();
    assert_eq!(s.local_date, "2026-01-05");
    assert!(s.occurred_at.starts_with("2026-01-0"), "{}", s.occurred_at);
    let rep =
        e.db.with_conn(|c| query_report_summary(c, e.biz, "2026-01-01", "2026-01-31"))
            .unwrap();
    assert_eq!(rep.sales_total_centavos, 3000);
    let err = sale(&e, 1, Some((e.cash, 3000)), Some("2999-01-01"), None).unwrap_err();
    assert!(err.contains("future"), "{err}");
    let err = sale(&e, 1, Some((e.cash, 3000)), Some("not-a-date"), None).unwrap_err();
    assert!(err.contains("valid date"), "{err}");
}

#[test]
fn credit_sale_partial_collections_overpayment_guard_and_void() {
    let e = setup();
    stock_in(&e, 10, 10_000, true);
    let cash0 = balance(&e, e.cash);

    // Credit requires a customer name.
    let err = sale(&e, 2, None, None, Some("  ")).unwrap_err();
    assert!(err.contains("customer"), "{err}");
    // Non-credit still needs full payment.
    assert!(sale(&e, 2, None, None, None).is_err());

    // Sold 2 x 30.00 = 60.00, down payment 20.00, backdated.
    let s = sale(
        &e,
        2,
        Some((e.cash, 2000)),
        Some("2026-06-01"),
        Some("Aling Nena"),
    )
    .unwrap();
    assert!(s.is_credit);
    assert_eq!(s.balance_centavos, 4000);
    assert_eq!(stock(&e).0, 8, "stock deducted at sale time");
    assert_eq!(balance(&e, e.cash), cash0 + 2000);

    // Accrual: profit counts the full sale on the sale date.
    let rep =
        e.db.with_conn(|c| query_report_summary(c, e.biz, "2026-06-01", "2026-06-01"))
            .unwrap();
    assert_eq!(rep.sales_total_centavos, 6000);
    assert_eq!(rep.gross_profit_centavos, 4000);
    assert_eq!(rep.credit_sales_centavos, 6000);
    assert_eq!(rep.credit_unpaid_centavos, 4000);

    let pending =
        e.db.with_conn(|c| sales::list_pending_payments(c, e.biz))
            .unwrap();
    assert_eq!(pending.total_owed_centavos, 4000);
    assert_eq!(pending.customers.len(), 1);
    assert_eq!(pending.customers[0].customer_name, "Aling Nena");

    let collect = |acct: i64, amt: i64| {
        e.db.with_conn(|c| {
            sales::collect_credit_payment(
                c,
                CollectCreditInput {
                    business_id: e.biz,
                    sale_id: s.id,
                    account_id: acct,
                    amount_centavos: amt,
                    note: None,
                    local_date: None,
                },
            )
        })
        .map_err(|e| format!("{e:?}"))
    };
    let err = collect(e.bank, 4001).unwrap_err();
    assert!(err.contains("more than the remaining"), "{err}");
    let err = collect(e.bank, 0).unwrap_err();
    assert!(err.contains("greater than zero"), "{err}");

    let d = collect(e.bank, 1500).unwrap();
    assert_eq!(d.balance_centavos, 2500);
    assert_eq!(balance(&e, e.bank), 1500);
    // Same account again is allowed (partial payments).
    let d = collect(e.bank, 2500).unwrap();
    assert_eq!(d.balance_centavos, 0);
    assert_eq!(d.collections.len(), 2);
    assert!(collect(e.bank, 100).unwrap_err().contains("fully paid"));

    let pending =
        e.db.with_conn(|c| sales::list_pending_payments(c, e.biz))
            .unwrap();
    assert_eq!(pending.total_owed_centavos, 0);

    let t = today();
    let dash =
        e.db.with_conn(|c| query_dashboard_summary(c, e.biz, &t, &t[..7]))
            .unwrap();
    assert_eq!(
        dash.today_received_centavos, 4000,
        "collections received today"
    );
    assert_eq!(dash.pending_payments_centavos, 0);

    // Void reverses down payment and collections.
    e.db.with_conn(|c| void_sale(c, e.biz, s.id, "cancelled"))
        .unwrap();
    assert_eq!(balance(&e, e.cash), cash0);
    assert_eq!(balance(&e, e.bank), 0);
    assert_eq!(stock(&e).0, 10);
    let d =
        e.db.with_conn(|c| sales::get_sale_detail(c, e.biz, s.id))
            .unwrap();
    assert!(d.collections.iter().all(|c| c.status == "voided"));
    assert!(collect(e.bank, 100).is_err());
}

#[test]
fn unpaid_credit_shows_as_owed_and_customer_suggestions() {
    let e = setup();
    stock_in(&e, 10, 10_000, true);
    let cash0 = balance(&e, e.cash);
    let s = sale(&e, 1, None, None, Some("Mang Tonyo")).unwrap();
    assert_eq!(s.balance_centavos, 3000);
    assert_eq!(balance(&e, e.cash), cash0);
    // Overpaid down payment rejected.
    assert!(sale(&e, 1, Some((e.cash, 3001)), None, Some("X")).is_err());
    sale(&e, 1, None, None, Some("mang tonyo")).unwrap();
    let names =
        e.db.with_conn(|c| sales::list_customer_names(c, e.biz))
            .unwrap();
    assert_eq!(names.len(), 1);
    let pending =
        e.db.with_conn(|c| sales::list_pending_payments(c, e.biz))
            .unwrap();
    assert_eq!(pending.customers.len(), 1);
    assert_eq!(pending.customers[0].sales.len(), 2);
    assert_eq!(pending.total_owed_centavos, 6000);
    let t = today();
    let dash =
        e.db.with_conn(|c| query_dashboard_summary(c, e.biz, &t, &t[..7]))
            .unwrap();
    assert_eq!(dash.pending_payments_centavos, 6000);
    assert_eq!(dash.pending_payments_count, 2);
    assert_eq!(dash.today_received_centavos, 0);
    assert_eq!(dash.today_sales_centavos, 6000);
}

#[test]
fn delete_products_removes_unused_and_hides_used() {
    let e = setup();
    let r =
        e.db.with_conn(|c| inventory::delete_product(c, e.biz, e.prod))
            .unwrap();
    assert_eq!(r.outcome, "removed");

    let p2 =
        e.db.with_conn(|c| {
            create_product(
                c,
                CreateProductInput {
                    business_id: e.biz,
                    name: "Sardines".into(),
                    default_price_centavos: 3000,
                    sku: None,
                    category_name: None,
                    unit: None,
                    sell_mode: None,
                    low_stock_threshold: None,
                    notes: None,
                },
            )
        })
        .unwrap()
        .id;
    let e = Env { prod: p2, ..e };
    stock_in(&e, 5, 5000, true);
    let s = sale(&e, 1, Some((e.cash, 3000)), None, None).unwrap();
    let r =
        e.db.with_conn(|c| inventory::delete_product(c, e.biz, p2))
            .unwrap();
    assert_eq!(r.outcome, "hidden");
    assert_eq!(r.remaining_stock, 4);
    let list =
        e.db.with_conn(|c| {
            ate_anne_lib::storage::inventory::list_products(c, e.biz, None, true, "name")
        })
        .unwrap();
    assert!(list.is_empty());
    assert!(e
        .db
        .with_conn(|c| inventory::restore_product(c, e.biz, p2))
        .is_err());
    let d =
        e.db.with_conn(|c| sales::get_sale_detail(c, e.biz, s.id))
            .unwrap();
    assert_eq!(d.items[0].product_name, "Sardines");
    // Name reusable.
    e.db.with_conn(|c| {
        create_product(
            c,
            CreateProductInput {
                business_id: e.biz,
                name: "Sardines".into(),
                default_price_centavos: 3000,
                sku: None,
                category_name: None,
                unit: None,
                sell_mode: None,
                low_stock_threshold: None,
                notes: None,
            },
        )
    })
    .unwrap();
}

#[test]
fn delete_accounts_rules_and_name_reuse() {
    let e = setup();
    let names = |e: &Env| -> Vec<String> {
        e.db.with_conn(|c| list_accounts(c, e.biz))
            .unwrap()
            .into_iter()
            .map(|a| a.name)
            .collect()
    };
    let bank_name: String =
        e.db.with_conn(|c| {
            Ok(
                c.query_row("SELECT name FROM accounts WHERE id = ?1", [e.bank], |r| {
                    r.get(0)
                })?,
            )
        })
        .unwrap();
    // Unused default Bank removed outright.
    let r =
        e.db.with_conn(|c| finance::delete_account(c, e.biz, e.bank))
            .unwrap();
    assert_eq!(r.outcome, "removed");
    assert!(!names(&e).contains(&bank_name));

    // Used account with balance cannot be deleted.
    stock_in(&e, 5, 5000, true);
    sale(&e, 1, Some((e.cash, 3000)), None, None).unwrap();
    let err =
        e.db.with_conn(|c| finance::delete_account(c, e.biz, e.cash))
            .unwrap_err();
    assert!(format!("{err:?}").contains("balance"), "{err:?}");

    // Used account at zero is archived; name reusable.
    let gcash =
        e.db.with_conn(|c| list_accounts(c, e.biz))
            .unwrap()
            .into_iter()
            .find(|a| a.name == "GCash")
            .unwrap()
            .id;
    sale(&e, 1, Some((gcash, 3000)), None, None).unwrap();
    e.db.with_conn(|c| {
        finance::adjust_balance(
            c,
            finance::AdjustBalanceInput {
                business_id: e.biz,
                account_id: gcash,
                counted_balance_centavos: 0,
                reason: "withdrawn".into(),
                local_date: None,
            },
        )
    })
    .unwrap();
    let r =
        e.db.with_conn(|c| finance::delete_account(c, e.biz, gcash))
            .unwrap();
    assert_eq!(r.outcome, "archived");
    assert!(!names(&e).contains(&"GCash".to_string()));
    e.db.with_conn(|c| {
        finance::create_account(
            c,
            finance::CreateAccountInput {
                business_id: e.biz,
                name: "GCash".into(),
                kind: "ewallet".into(),
                opening_balance_centavos: None,
            },
        )
    })
    .unwrap();
    let kept: String =
        e.db.with_conn(|c| {
            Ok(
                c.query_row("SELECT name FROM accounts WHERE id = ?1", [gcash], |r| {
                    r.get(0)
                })?,
            )
        })
        .unwrap();
    assert_eq!(kept, "GCash", "history keeps the archived account name");

    // Cannot delete down to zero accounts.
    let ids: Vec<i64> =
        e.db.with_conn(|c| list_accounts(c, e.biz))
            .unwrap()
            .iter()
            .map(|a| a.id)
            .collect();
    for id in &ids {
        e.db.with_conn(|c| {
            finance::adjust_balance(
                c,
                finance::AdjustBalanceInput {
                    business_id: e.biz,
                    account_id: *id,
                    counted_balance_centavos: 0,
                    reason: "settle".into(),
                    local_date: None,
                },
            )
        })
        .ok();
        let _ = e.db.with_conn(|c| finance::delete_account(c, e.biz, *id));
    }
    let left: Vec<i64> =
        e.db.with_conn(|c| list_accounts(c, e.biz))
            .unwrap()
            .iter()
            .map(|a| a.id)
            .collect();
    assert_eq!(left.len(), 1);
    let err =
        e.db.with_conn(|c| finance::delete_account(c, e.biz, left[0]))
            .unwrap_err();
    assert!(format!("{err:?}").contains("at least one"), "{err:?}");
}

#[test]
fn v1_database_migrates_and_v1_backup_restores() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("v1.sqlite");
    {
        let conn = Connection::open(&path).unwrap();
        conn.execute_batch(include_str!("../migrations/0001_init.sql"))
            .unwrap();
        conn.pragma_update(None, "user_version", 1).unwrap();
        conn.execute_batch(
            "INSERT INTO businesses (id, name, created_at) VALUES (1, 'Old Shop', '2026-01-01');
             INSERT INTO business_settings (business_id) VALUES (1);
             INSERT INTO accounts (id, business_id, name, kind, balance_centavos, sort_order) VALUES (1, 1, 'Cash', 'cash', 0, 1), (2, 1, 'Bank', 'bank', 0, 2);
             INSERT INTO products (id, business_id, name, default_price_centavos, stock_qty, stock_value_centavos) VALUES (1, 1, 'Rice', 5000, 3, 3000);",
        )
        .unwrap();
    }
    let db = Database::open_file(&path).unwrap();
    let v: i64 = db
        .with_conn(|c| Ok(c.query_row("PRAGMA user_version", [], |r| r.get(0))?))
        .unwrap();
    assert_eq!(v, backup::CURRENT_SCHEMA_VERSION);
    let fk: i64 = db
        .with_conn(|c| Ok(c.query_row("PRAGMA foreign_keys", [], |r| r.get(0))?))
        .unwrap();
    assert_eq!(fk, 1);
    let violations: i64 = db
        .with_conn(|c| {
            Ok(
                c.query_row("SELECT COUNT(*) FROM pragma_foreign_key_check", [], |r| {
                    r.get(0)
                })?,
            )
        })
        .unwrap();
    assert_eq!(violations, 0);
    let n: i64 = db
        .with_conn(|c| Ok(c.query_row("SELECT COUNT(*) FROM accounts", [], |r| r.get(0))?))
        .unwrap();
    assert_eq!(n, 2);
    let stock: i64 = db
        .with_conn(|c| {
            Ok(
                c.query_row("SELECT stock_qty FROM products WHERE id = 1", [], |r| {
                    r.get(0)
                })?,
            )
        })
        .unwrap();
    assert_eq!(stock, 3);

    // Build a v1 backup file from the v1 schema and restore it.
    let bpath = dir.path().join("v1-backup.sqlite");
    {
        let conn = Connection::open(&bpath).unwrap();
        conn.execute_batch(include_str!("../migrations/0001_init.sql"))
            .unwrap();
        conn.pragma_update(None, "user_version", 1).unwrap();
        conn.execute_batch(
            "INSERT INTO businesses (id, name, created_at) VALUES (1, 'Backup Shop', '2026-01-01');
             INSERT INTO business_settings (business_id) VALUES (1);
             INSERT INTO accounts (id, business_id, name, kind, balance_centavos, sort_order) VALUES (1, 1, 'Cash', 'cash', 0, 1);",
        )
        .unwrap();
    }
    backup::validate_backup_file(&bpath).expect("v1 backup accepted");
    backup::restore_backup(&db, Path::new(&bpath)).expect("v1 backup restores");
    let name: String = db
        .with_conn(|c| {
            Ok(c.query_row("SELECT name FROM businesses WHERE id = 1", [], |r| r.get(0))?)
        })
        .unwrap();
    assert_eq!(name, "Backup Shop");
    let v: i64 = db
        .with_conn(|c| Ok(c.query_row("PRAGMA user_version", [], |r| r.get(0))?))
        .unwrap();
    assert_eq!(v, backup::CURRENT_SCHEMA_VERSION);
    let rep = db.with_conn(|c| backup::run_integrity_check(c)).unwrap();
    assert!(rep.ok, "{}", rep.summary);
    let _ = reports::get_dashboard_summary;
}
