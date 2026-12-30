use ate_anne_lib::services::business::{
    archive_business, create_business, get_business_detail, get_startup_state, restore_business,
    set_theme, switch_business, update_business, CreateBusinessInput, UpdateBusinessInput,
};
use ate_anne_lib::storage::business::list_accounts;
use ate_anne_lib::storage::connection::Database;
use rusqlite::params;
use tempfile::tempdir;

#[test]
fn fresh_database_has_no_seeded_businesses() {
    let dir = tempdir().unwrap();
    let db = Database::open_file(&dir.path().join("ate_anne.sqlite")).unwrap();

    let state = db.with_conn(|c| get_startup_state(c)).unwrap();
    assert!(state.businesses.is_empty());
    assert!(state.active_business.is_none());
    assert_eq!(state.theme, "system");
}

#[test]
fn create_business_seeds_four_default_accounts_and_persists_across_reopen() {
    let dir = tempdir().unwrap();
    let db_path = dir.path().join("ate_anne.sqlite");

    let created_id = {
        let db = Database::open_file(&db_path).unwrap();
        let detail = db
            .with_conn(|c| {
                create_business(
                    c,
                    CreateBusinessInput {
                        name: "  Tindahan  ".into(),
                        currency: None,
                        low_stock_default: None,
                        low_stock_kilo_default: None,
                        receipt_footer: Some("Salamat!".into()),
                    },
                )
            })
            .unwrap();

        assert_eq!(detail.business.name, "Tindahan");
        assert_eq!(detail.business.status, "active");
        assert_eq!(detail.settings.currency, "PHP");
        assert_eq!(detail.settings.low_stock_default, 5);
        assert_eq!(detail.settings.low_stock_kilo_default, 1000);
        assert_eq!(detail.settings.receipt_footer, "Salamat!");

        let names: Vec<String> = detail.accounts.iter().map(|a| a.name.clone()).collect();
        assert_eq!(names, vec!["Cash", "GCash", "Maya", "Bank"]);
        assert!(detail.accounts.iter().all(|a| a.balance_centavos == 0));

        db.with_conn(|c| set_theme(c, "dark")).unwrap();
        detail.business.id
    };

    // Reopen from disk — simulates app restart
    let reopened = Database::open_file(&db_path).unwrap();
    let state = reopened.with_conn(|c| get_startup_state(c)).unwrap();
    assert_eq!(state.theme, "dark");
    assert_eq!(state.businesses.len(), 1);
    let active = state
        .active_business
        .expect("last business should be active");
    assert_eq!(active.business.id, created_id);
    assert_eq!(active.business.name, "Tindahan");
    assert_eq!(active.accounts.len(), 4);
}

#[test]
fn switch_edit_archive_and_restore_business_lifecycle() {
    let dir = tempdir().unwrap();
    let db = Database::open_file(&dir.path().join("ate_anne.sqlite")).unwrap();

    let a = db
        .with_conn(|c| {
            create_business(
                c,
                CreateBusinessInput {
                    name: "Alpha Store".into(),
                    currency: None,
                    low_stock_default: None,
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
                    name: "Beta Kiosk".into(),
                    currency: Some("PHP".into()),
                    low_stock_default: Some(5),
                    low_stock_kilo_default: None,
                    receipt_footer: None,
                },
            )
        })
        .unwrap();

    // Last created business (Beta) is remembered
    let state = db.with_conn(|c| get_startup_state(c)).unwrap();
    assert_eq!(state.active_business.unwrap().business.id, b.business.id);

    // Switch back to Alpha
    let switched = db.with_conn(|c| switch_business(c, a.business.id)).unwrap();
    assert_eq!(switched.business.name, "Alpha Store");

    // Edit Alpha — Beta must remain untouched
    let edited = db
        .with_conn(|c| {
            update_business(
                c,
                UpdateBusinessInput {
                    business_id: a.business.id,
                    name: "Alpha Main".into(),
                    currency: Some("PHP".into()),
                    low_stock_default: Some(3),
                    low_stock_kilo_default: None,
                    receipt_footer: Some("Thank you".into()),
                },
            )
        })
        .unwrap();
    assert_eq!(edited.business.name, "Alpha Main");
    assert_eq!(edited.settings.low_stock_default, 3);

    let beta_check = db
        .with_conn(|c| get_business_detail(c, b.business.id))
        .unwrap();
    assert_eq!(beta_check.business.name, "Beta Kiosk");
    assert_eq!(beta_check.settings.low_stock_default, 5);

    // Archive Alpha (the currently active business) -> startup has no active business
    let archived = db
        .with_conn(|c| archive_business(c, a.business.id))
        .unwrap();
    assert_eq!(archived.status, "archived");
    assert!(archived.archived_at.is_some());

    let state_after_archive = db.with_conn(|c| get_startup_state(c)).unwrap();
    assert!(state_after_archive.active_business.is_none());

    // Cannot switch to or edit an archived business
    assert!(db.with_conn(|c| switch_business(c, a.business.id)).is_err());
    assert!(db
        .with_conn(|c| {
            update_business(
                c,
                UpdateBusinessInput {
                    business_id: a.business.id,
                    name: "Should Fail".into(),
                    currency: None,
                    low_stock_default: None,
                    low_stock_kilo_default: None,
                    receipt_footer: None,
                },
            )
        })
        .is_err());

    // Restore Alpha -> can switch to it again
    let restored = db
        .with_conn(|c| restore_business(c, a.business.id))
        .unwrap();
    assert_eq!(restored.business.status, "active");
    let switched_again = db.with_conn(|c| switch_business(c, a.business.id)).unwrap();
    assert_eq!(switched_again.business.id, a.business.id);
}

#[test]
fn business_isolation_is_enforced_by_queries_and_composite_foreign_keys() {
    let db = Database::open_in_memory().unwrap();

    let a = db
        .with_conn(|c| {
            create_business(
                c,
                CreateBusinessInput {
                    name: "Shop A".into(),
                    currency: None,
                    low_stock_default: None,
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
                    low_stock_default: None,
                    low_stock_kilo_default: None,
                    receipt_footer: None,
                },
            )
        })
        .unwrap();

    let a_account_id = a.accounts[0].id;
    let b_account_id = b.accounts[0].id;
    assert_ne!(a_account_id, b_account_id);

    // Each business only sees its own accounts
    let accounts_a = db.with_conn(|c| list_accounts(c, a.business.id)).unwrap();
    let accounts_b = db.with_conn(|c| list_accounts(c, b.business.id)).unwrap();
    assert!(accounts_a.iter().all(|ac| ac.business_id == a.business.id));
    assert!(accounts_b.iter().all(|ac| ac.business_id == b.business.id));

    // Composite FK must reject linking a money_entry in Shop B to an account from Shop A
    let cross_money = db.with_conn(|c| {
        c.execute(
            "INSERT INTO money_entries
             (business_id, account_id, amount_centavos, entry_type, occurred_at, local_date)
             VALUES (?1, ?2, 10000, 'opening', '2026-12-29T00:00:00Z', '2026-12-29')",
            params![b.business.id, a_account_id],
        )?;
        Ok(())
    });
    assert!(
        cross_money.is_err(),
        "SQLite composite FK must block cross-business money_entries"
    );

    // Composite FK must reject linking a product in Shop B to a category from Shop A
    let cat_a: i64 = db
        .with_conn(|c| {
            c.execute(
                "INSERT INTO categories (business_id, name) VALUES (?1, 'Drinks')",
                params![a.business.id],
            )?;
            Ok(c.last_insert_rowid())
        })
        .unwrap();

    let cross_product = db.with_conn(|c| {
        c.execute(
            "INSERT INTO products (business_id, name, category_id, default_price_centavos)
             VALUES (?1, 'Water', ?2, 2000)",
            params![b.business.id, cat_a],
        )?;
        Ok(())
    });
    assert!(
        cross_product.is_err(),
        "SQLite composite FK must block cross-business product -> category links"
    );

    // Composite FK must reject linking a sale in Shop B to a change_account_id from Shop A
    let cross_sale = db.with_conn(|c| {
        c.execute(
            "INSERT INTO sales
             (business_id, receipt_no, subtotal_centavos, discount_centavos, total_centavos,
              change_centavos, change_account_id, occurred_at, local_date)
             VALUES (?1, 1, 5000, 0, 5000, 1000, ?2, '2026-12-29T00:00:00Z', '2026-12-29')",
            params![b.business.id, a_account_id],
        )?;
        Ok(())
    });
    assert!(
        cross_sale.is_err(),
        "SQLite composite FK must block cross-business sale -> account links"
    );
}

#[test]
fn empty_business_name_is_rejected_without_creating_rows() {
    let db = Database::open_in_memory().unwrap();
    let err = db.with_conn(|c| {
        create_business(
            c,
            CreateBusinessInput {
                name: "   ".into(),
                currency: None,
                low_stock_default: None,
                low_stock_kilo_default: None,
                receipt_footer: None,
            },
        )
    });
    assert!(err.is_err());

    let state = db.with_conn(|c| get_startup_state(c)).unwrap();
    assert!(state.businesses.is_empty());
}
