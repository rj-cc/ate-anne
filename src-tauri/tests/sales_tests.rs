use ate_anne_lib::services::business::{create_business, CreateBusinessInput};
use ate_anne_lib::services::inventory::{
    adjust_stock, create_product, get_product_detail, set_opening_stock, AdjustStockInput,
    CreateProductInput, OpeningStockInput,
};
use ate_anne_lib::services::sales::{
    get_sale_detail, record_sale, void_sale, NewSaleItemInput, NewSalePaymentInput, RecordSaleInput,
};
use ate_anne_lib::storage::business::list_accounts;
use ate_anne_lib::storage::connection::Database;

#[test]
fn split_payment_with_sukli_from_another_account_and_void_reversal() {
    let db = Database::open_in_memory().unwrap();
    let biz = db
        .with_conn(|c| {
            create_business(
                c,
                CreateBusinessInput {
                    name: "Kanto Mart".into(),
                    currency: None,
                    low_stock_default: None,
                    low_stock_kilo_default: None,
                    receipt_footer: Some("Salamat!".into()),
                },
            )
        })
        .unwrap();

    let cash_id = biz.accounts.iter().find(|a| a.name == "Cash").unwrap().id;
    let gcash_id = biz.accounts.iter().find(|a| a.name == "GCash").unwrap().id;

    let prod = db
        .with_conn(|c| {
            create_product(
                c,
                CreateProductInput {
                    business_id: biz.business.id,
                    name: "Cold Brew".into(),
                    default_price_centavos: 19750,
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

    db.with_conn(|c| {
        set_opening_stock(
            c,
            OpeningStockInput {
                business_id: biz.business.id,
                product_id: prod.id,
                qty: 10,
                total_cost_centavos: 100000, // ₱100.00 each
                note: None,
                local_date: Some("2026-12-29".into()),
            },
        )
    })
    .unwrap();

    db.with_conn(|c| {
        ate_anne_lib::services::finance::set_starting_balances(
            c,
            ate_anne_lib::services::finance::SetStartingBalancesInput {
                business_id: biz.business.id,
                entries: vec![ate_anne_lib::services::finance::StartingBalanceEntry {
                    account_id: gcash_id,
                    amount_centavos: 50_000,
                }],
                local_date: Some("2026-12-29".into()),
            },
        )
    })
    .unwrap();

    // Sale of 2 Cold Brew = ₱395.00; paid ₱500.00 Cash, ₱105.00 sukli via GCash
    let sale = db
        .with_conn(|c| {
            record_sale(
                c,
                RecordSaleInput {
                    is_credit: None,
                    customer_name: None,
                    due_date: None,
                    business_id: biz.business.id,
                    items: vec![NewSaleItemInput {
                        product_id: prod.id,
                        qty: 2,
                        unit_price_centavos: 19750,
                        line_total_centavos: None,
                        entered_by_amount: None,
                    }],
                    discount_centavos: None,
                    payments: vec![NewSalePaymentInput {
                        account_id: cash_id,
                        amount_centavos: 50000,
                    }],
                    change_account_id: Some(gcash_id),
                    note: Some("Split sukli test".into()),
                    local_date: Some("2026-12-29".into()),
                },
            )
        })
        .unwrap();

    assert_eq!(sale.total_centavos, 39500);
    assert_eq!(sale.change_centavos, 10500);
    assert_eq!(sale.cogs_centavos, 20000);
    assert_eq!(sale.profit_centavos, 19500);
    assert!(sale.receipt_text.contains("Receipt #1"));
    assert!(sale.receipt_text.contains("Salamat!"));

    // Check balances: Cash +50000, GCash -10500
    let accts = db.with_conn(|c| list_accounts(c, biz.business.id)).unwrap();
    let cash_bal = accts
        .iter()
        .find(|a| a.id == cash_id)
        .unwrap()
        .balance_centavos;
    let gcash_bal = accts
        .iter()
        .find(|a| a.id == gcash_id)
        .unwrap()
        .balance_centavos;
    assert_eq!(cash_bal, 50000);
    assert_eq!(gcash_bal, 39500);
    assert_eq!(cash_bal + gcash_bal, 89500);

    // Check stock deducted to 8 units worth ₱800.00
    let pd = db
        .with_conn(|c| get_product_detail(c, biz.business.id, prod.id))
        .unwrap();
    assert_eq!(pd.product.stock_qty, 8);
    assert_eq!(pd.product.stock_value_centavos, 80000);

    // Void the sale -> stock returns to 10 / ₱1000, Cash back to 0, GCash back to 0
    let voided = db
        .with_conn(|c| void_sale(c, biz.business.id, sale.id, "Customer cancelled"))
        .unwrap();
    assert_eq!(voided.status, "voided");

    let accts_after = db.with_conn(|c| list_accounts(c, biz.business.id)).unwrap();
    assert_eq!(
        accts_after
            .iter()
            .find(|a| a.id == cash_id)
            .unwrap()
            .balance_centavos,
        0
    );
    assert_eq!(
        accts_after
            .iter()
            .find(|a| a.id == gcash_id)
            .unwrap()
            .balance_centavos,
        50000
    );

    let pd_after = db
        .with_conn(|c| get_product_detail(c, biz.business.id, prod.id))
        .unwrap();
    assert_eq!(pd_after.product.stock_qty, 10);
    assert_eq!(pd_after.product.stock_value_centavos, 100000);

    // Double void must be refused
    assert!(db
        .with_conn(|c| void_sale(c, biz.business.id, sale.id, "Again"))
        .is_err());
}

#[test]
fn historical_profit_unchanged_after_cost_change_and_atomic_rollback_on_error() {
    let db = Database::open_in_memory().unwrap();
    let biz = db
        .with_conn(|c| {
            create_business(
                c,
                CreateBusinessInput {
                    name: "Shop".into(),
                    currency: None,
                    low_stock_default: None,
                    low_stock_kilo_default: None,
                    receipt_footer: None,
                },
            )
        })
        .unwrap();
    let cash_id = biz.accounts[0].id;

    let p1 = db
        .with_conn(|c| {
            create_product(
                c,
                CreateProductInput {
                    business_id: biz.business.id,
                    name: "Item 1".into(),
                    default_price_centavos: 10000,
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
    let p2 = db
        .with_conn(|c| {
            create_product(
                c,
                CreateProductInput {
                    business_id: biz.business.id,
                    name: "Item 2".into(),
                    default_price_centavos: 5000,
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

    db.with_conn(|c| {
        set_opening_stock(
            c,
            OpeningStockInput {
                business_id: biz.business.id,
                product_id: p1.id,
                qty: 5,
                total_cost_centavos: 25000, // ₱50 each
                note: None,
                local_date: Some("2026-12-29".into()),
            },
        )
    })
    .unwrap();
    db.with_conn(|c| {
        set_opening_stock(
            c,
            OpeningStockInput {
                business_id: biz.business.id,
                product_id: p2.id,
                qty: 1,
                total_cost_centavos: 2000,
                note: None,
                local_date: Some("2026-12-29".into()),
            },
        )
    })
    .unwrap();

    // Record valid sale of 1 Item 1 with ₱10 discount -> total ₱90, COGS ₱50, profit ₱40
    let s1 = db
        .with_conn(|c| {
            record_sale(
                c,
                RecordSaleInput {
                    is_credit: None,
                    customer_name: None,
                    due_date: None,
                    business_id: biz.business.id,
                    items: vec![NewSaleItemInput {
                        product_id: p1.id,
                        qty: 1,
                        unit_price_centavos: 10000,
                        line_total_centavos: None,
                        entered_by_amount: None,
                    }],
                    discount_centavos: Some(1000),
                    payments: vec![NewSalePaymentInput {
                        account_id: cash_id,
                        amount_centavos: 9000,
                    }],
                    change_account_id: None,
                    note: None,
                    local_date: Some("2026-12-29".into()),
                },
            )
        })
        .unwrap();
    assert_eq!(s1.profit_centavos, 4000);

    // Increase Item 1 stock at a much higher cost (₱80 each)
    db.with_conn(|c| {
        adjust_stock(
            c,
            AdjustStockInput {
                business_id: biz.business.id,
                product_id: p1.id,
                counted_qty: 10,
                added_unit_cost_centavos: Some(8000),
                reason: "Restock test".into(),
                local_date: Some("2026-12-29".into()),
            },
        )
    })
    .unwrap();

    // Earlier sale's profit MUST remain ₱40.00!
    let s1_reloaded = db
        .with_conn(|c| get_sale_detail(c, biz.business.id, s1.id))
        .unwrap();
    assert_eq!(s1_reloaded.cogs_centavos, 5000);
    assert_eq!(s1_reloaded.profit_centavos, 4000);

    // Atomicity: a 2-line sale where line 1 is valid (Item 1) and line 2 fails (Item 2 qty 5 > 1)
    // must roll back completely — Item 1 stock and Cash balance must NOT change!
    let fail = db.with_conn(|c| {
        record_sale(
            c,
            RecordSaleInput {
                is_credit: None,
                customer_name: None,
                due_date: None,
                business_id: biz.business.id,
                items: vec![
                    NewSaleItemInput {
                        product_id: p1.id,
                        qty: 2,
                        unit_price_centavos: 10000,
                        line_total_centavos: None,
                        entered_by_amount: None,
                    },
                    NewSaleItemInput {
                        product_id: p2.id,
                        qty: 5,
                        unit_price_centavos: 5000,
                        line_total_centavos: None,
                        entered_by_amount: None,
                    },
                ],
                discount_centavos: None,
                payments: vec![NewSalePaymentInput {
                    account_id: cash_id,
                    amount_centavos: 45000,
                }],
                change_account_id: None,
                note: None,
                local_date: Some("2026-12-29".into()),
            },
        )
    });
    assert!(fail.is_err());

    let p1_check = db
        .with_conn(|c| get_product_detail(c, biz.business.id, p1.id))
        .unwrap();
    assert_eq!(p1_check.product.stock_qty, 10);
    let accts = db.with_conn(|c| list_accounts(c, biz.business.id)).unwrap();
    assert_eq!(
        accts
            .iter()
            .find(|a| a.id == cash_id)
            .unwrap()
            .balance_centavos,
        9000
    );
}
