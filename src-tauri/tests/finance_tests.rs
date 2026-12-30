use ate_anne_lib::services::business::{create_business, CreateBusinessInput};
use ate_anne_lib::services::finance::{
    adjust_balance, get_owner_money_overview, record_expense, record_owner_entry, record_stock_in,
    record_transfer, void_expense, void_owner_entry, void_stock_in, void_transfer,
    AdjustBalanceInput, RecordExpenseInput, RecordOwnerEntryInput, RecordStockInInput,
    RecordTransferInput, StockInLineInput,
};
use ate_anne_lib::services::inventory::{create_product, get_product_detail, CreateProductInput};
use ate_anne_lib::storage::business::list_accounts;
use ate_anne_lib::storage::connection::Database;
use ate_anne_lib::storage::finance::list_expenses;

#[test]
fn multi_line_stock_in_shipping_allocation_and_void() {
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
                    receipt_footer: None,
                },
            )
        })
        .unwrap();
    let cash_id = biz.accounts.iter().find(|a| a.name == "Cash").unwrap().id;

    // Give Cash ₱10,000 starting balance via adjust_balance
    db.with_conn(|c| {
        adjust_balance(
            c,
            AdjustBalanceInput {
                business_id: biz.business.id,
                account_id: cash_id,
                counted_balance_centavos: 1_000_000,
                reason: "Starting cash".into(),
                local_date: Some("2026-12-29".into()),
            },
        )
    })
    .unwrap();

    let p1 = db
        .with_conn(|c| {
            create_product(
                c,
                CreateProductInput {
                    business_id: biz.business.id,
                    name: "Beans Pack A".into(),
                    default_price_centavos: 35000,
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
                    name: "Beans Pack B".into(),
                    default_price_centavos: 38000,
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

    // Multi-line stock in: 10 x ₱2400 + 12 x ₱2762 + ₱180 shipping = ₱5,342
    let si = db
        .with_conn(|c| {
            record_stock_in(
                c,
                RecordStockInInput {
                    is_opening: None,
                    business_id: biz.business.id,
                    account_id: Some(cash_id),
                    lines: vec![
                        StockInLineInput {
                            product_id: p1.id,
                            qty: 10,
                            line_amount_centavos: 240_000,
                        },
                        StockInLineInput {
                            product_id: p2.id,
                            qty: 12,
                            line_amount_centavos: 276_200,
                        },
                    ],
                    shipping_centavos: Some(18_000),
                    supplier_note: Some("Metro Roasters".into()),
                    local_date: Some("2026-12-29".into()),
                },
            )
        })
        .unwrap();

    assert_eq!(si.total_centavos, 534_200);
    assert_eq!(
        si.lines
            .iter()
            .map(|l| l.shipping_share_centavos)
            .sum::<i64>(),
        18_000
    );
    assert_eq!(
        si.lines.iter().map(|l| l.landed_cost_centavos).sum::<i64>(),
        534_200
    );

    // Cash deducted once by ₱5,342 -> ₱4,658 remaining
    let cash_bal = db
        .with_conn(|c| list_accounts(c, biz.business.id))
        .unwrap()
        .into_iter()
        .find(|a| a.id == cash_id)
        .unwrap()
        .balance_centavos;
    assert_eq!(cash_bal, 1_000_000 - 534_200);

    // Stock added to both products
    assert_eq!(
        db.with_conn(|c| get_product_detail(c, biz.business.id, p1.id))
            .unwrap()
            .product
            .stock_qty,
        10
    );
    assert_eq!(
        db.with_conn(|c| get_product_detail(c, biz.business.id, p2.id))
            .unwrap()
            .product
            .stock_qty,
        12
    );

    // Void stock in -> restores Cash to ₱10,000 and stock to 0
    db.with_conn(|c| void_stock_in(c, biz.business.id, si.id, "Wrong supplier"))
        .unwrap();
    let cash_restored = db
        .with_conn(|c| list_accounts(c, biz.business.id))
        .unwrap()
        .into_iter()
        .find(|a| a.id == cash_id)
        .unwrap()
        .balance_centavos;
    assert_eq!(cash_restored, 1_000_000);
    assert_eq!(
        db.with_conn(|c| get_product_detail(c, biz.business.id, p1.id))
            .unwrap()
            .product
            .stock_qty,
        0
    );
}

#[test]
fn transfer_with_fee_expenses_and_owner_money() {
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
    let cash_id = biz.accounts.iter().find(|a| a.name == "Cash").unwrap().id;
    let gcash_id = biz.accounts.iter().find(|a| a.name == "GCash").unwrap().id;

    db.with_conn(|c| {
        ate_anne_lib::services::finance::set_starting_balances(
            c,
            ate_anne_lib::services::finance::SetStartingBalancesInput {
                business_id: biz.business.id,
                entries: vec![
                    ate_anne_lib::services::finance::StartingBalanceEntry {
                        account_id: gcash_id,
                        amount_centavos: 200_000,
                    },
                    ate_anne_lib::services::finance::StartingBalanceEntry {
                        account_id: cash_id,
                        amount_centavos: 100_000,
                    },
                ],
                local_date: Some("2026-12-29".into()),
            },
        )
    })
    .unwrap();

    // Transfer ₱1,000 from GCash to Cash with ₱15 fee
    let tr = db
        .with_conn(|c| {
            record_transfer(
                c,
                RecordTransferInput {
                    business_id: biz.business.id,
                    from_account_id: gcash_id,
                    to_account_id: cash_id,
                    amount_centavos: 100_000,
                    fee_centavos: Some(1_500),
                    note: Some("Cash out".into()),
                    local_date: Some("2026-12-29".into()),
                },
            )
        })
        .unwrap();

    let accts = db.with_conn(|c| list_accounts(c, biz.business.id)).unwrap();
    assert_eq!(
        accts
            .iter()
            .find(|a| a.id == gcash_id)
            .unwrap()
            .balance_centavos,
        98_500
    );
    assert_eq!(
        accts
            .iter()
            .find(|a| a.id == cash_id)
            .unwrap()
            .balance_centavos,
        200_000
    );

    // Fee was recorded as a transfer_fee expense
    let exps = db
        .with_conn(|c| list_expenses(c, biz.business.id, 50))
        .unwrap();
    assert_eq!(exps.len(), 1);
    assert_eq!(exps[0].source, "transfer_fee");
    assert_eq!(exps[0].amount_centavos, 1_500);

    // Cannot void transfer_fee expense directly
    assert!(db
        .with_conn(|c| void_expense(c, biz.business.id, exps[0].id))
        .is_err());

    // Voiding the transfer reverses both balances AND voids the fee expense
    db.with_conn(|c| void_transfer(c, biz.business.id, tr.id))
        .unwrap();
    let accts2 = db.with_conn(|c| list_accounts(c, biz.business.id)).unwrap();
    assert_eq!(
        accts2
            .iter()
            .find(|a| a.id == gcash_id)
            .unwrap()
            .balance_centavos,
        200_000
    );
    assert_eq!(
        accts2
            .iter()
            .find(|a| a.id == cash_id)
            .unwrap()
            .balance_centavos,
        100_000
    );
    let exps2 = db
        .with_conn(|c| list_expenses(c, biz.business.id, 50))
        .unwrap();
    assert_eq!(exps2[0].status, "voided");

    // Manual expense + void
    let exp = db
        .with_conn(|c| {
            record_expense(
                c,
                RecordExpenseInput {
                    business_id: biz.business.id,
                    account_id: cash_id,
                    category: "Packaging".into(),
                    description: Some("Paper bags".into()),
                    amount_centavos: 25_000,
                    local_date: Some("2026-12-29".into()),
                },
            )
        })
        .unwrap();
    assert_eq!(exp.amount_centavos, 25_000);
    db.with_conn(|c| void_expense(c, biz.business.id, exp.id))
        .unwrap();

    // Owner withdrawal + contribution
    let w = db
        .with_conn(|c| {
            record_owner_entry(
                c,
                RecordOwnerEntryInput {
                    business_id: biz.business.id,
                    direction: "withdrawal".into(),
                    account_id: cash_id,
                    amount_centavos: 50_000,
                    tag: Some("Personal".into()),
                    note: None,
                    local_date: Some("2026-12-29".into()),
                },
            )
        })
        .unwrap();
    db.with_conn(|c| {
        record_owner_entry(
            c,
            RecordOwnerEntryInput {
                business_id: biz.business.id,
                direction: "contribution".into(),
                account_id: cash_id,
                amount_centavos: 20_000,
                tag: None,
                note: Some("Extra float".into()),
                local_date: Some("2026-12-29".into()),
            },
        )
    })
    .unwrap();

    let om = db
        .with_conn(|c| get_owner_money_overview(c, biz.business.id))
        .unwrap();
    assert_eq!(om.total_withdrawals_centavos, 50_000);
    assert_eq!(om.total_contributions_centavos, 20_000);
    assert_eq!(om.net_draws_centavos, 30_000);

    db.with_conn(|c| void_owner_entry(c, biz.business.id, w.id))
        .unwrap();
    let om2 = db
        .with_conn(|c| get_owner_money_overview(c, biz.business.id))
        .unwrap();
    assert_eq!(om2.total_withdrawals_centavos, 0);
    assert_eq!(om2.net_draws_centavos, -20_000);
}
