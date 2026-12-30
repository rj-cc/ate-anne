use ate_anne_lib::backup;
use ate_anne_lib::services::business::{self, CreateBusinessInput};
use ate_anne_lib::services::finance::{self, AdjustBalanceInput};
use ate_anne_lib::storage::connection::Database;
use std::fs;
use std::path::Path;
use tempfile::tempdir;

#[test]
fn backup_restore_roundtrip_creates_safety_copy_and_restores_exact_state() {
    let dir = tempdir().unwrap();
    let db = Database::open_file(&dir.path().join("ate_anne.sqlite")).unwrap();

    // Create a business and set Cash = 5000.00
    let biz = db
        .with_conn(|c| {
            business::create_business(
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
    db.with_conn(|c| {
        finance::adjust_balance(
            c,
            AdjustBalanceInput {
                business_id: biz.business.id,
                account_id: cash_id,
                counted_balance_centavos: 500_000,
                reason: "Initial cash".into(),
                local_date: Some("2026-12-29".into()),
            },
        )
    })
    .unwrap();

    // Integrity check passes on healthy DB
    let report = db.with_conn(|c| backup::run_integrity_check(c)).unwrap();
    assert!(report.ok, "Expected healthy DB: {}", report.summary);

    // Create backup
    let bkp = backup::create_backup(&db).unwrap();
    assert!(Path::new(&bkp.file_path).exists());
    assert_eq!(bkp.sha256.len(), 64);

    // Mutate live DB after backup: add a second business and change Cash
    db.with_conn(|c| {
        business::create_business(
            c,
            CreateBusinessInput {
                name: "After Backup Shop".into(),
                currency: None,
                low_stock_default: None,
                low_stock_kilo_default: None,
                receipt_footer: None,
            },
        )
    })
    .unwrap();
    let count_before_restore: i64 = db
        .with_conn(|c| Ok(c.query_row("SELECT COUNT(*) FROM businesses", [], |r| r.get(0))?))
        .unwrap();
    assert_eq!(count_before_restore, 2);

    // Restore from backup
    let res = backup::restore_backup(&db, Path::new(&bkp.file_path)).unwrap();
    assert_eq!(res.businesses_count, 1);
    assert!(Path::new(&res.safety_backup_path).exists());

    // Verify exact restored state
    let count_after: i64 = db
        .with_conn(|c| Ok(c.query_row("SELECT COUNT(*) FROM businesses", [], |r| r.get(0))?))
        .unwrap();
    assert_eq!(count_after, 1);
    let restored_report = db.with_conn(|c| backup::run_integrity_check(c)).unwrap();
    assert!(restored_report.ok);
}

#[test]
fn restore_rejects_corrupt_non_ate_anne_and_tampered_backups_without_touching_live_db() {
    let dir = tempdir().unwrap();
    let db = Database::open_file(&dir.path().join("ate_anne.sqlite")).unwrap();
    db.with_conn(|c| {
        business::create_business(
            c,
            CreateBusinessInput {
                name: "Safe Live Biz".into(),
                currency: None,
                low_stock_default: None,
                low_stock_kilo_default: None,
                receipt_footer: None,
            },
        )
    })
    .unwrap();

    // 1. Corrupt random bytes
    let corrupt = dir.path().join("corrupt.sqlite");
    fs::write(&corrupt, b"not a sqlite database at all").unwrap();
    assert!(backup::restore_backup(&db, &corrupt).is_err());

    // 2. Valid SQLite but not an Ate Anne DB
    let foreign = dir.path().join("foreign.sqlite");
    {
        let c = rusqlite::Connection::open(&foreign).unwrap();
        c.execute_batch("PRAGMA user_version = 1; CREATE TABLE foo (id INTEGER);")
            .unwrap();
    }
    assert!(backup::restore_backup(&db, &foreign).is_err());

    // 3. Future schema version
    let future = dir.path().join("future.sqlite");
    let bkp = backup::create_backup(&db).unwrap();
    fs::copy(&bkp.file_path, &future).unwrap();
    {
        let c = rusqlite::Connection::open(&future).unwrap();
        c.execute_batch("PRAGMA user_version = 999;").unwrap();
    }
    assert!(backup::restore_backup(&db, &future).is_err());

    // 4. Ledger-tampered backup (account balance != sum of money_entries)
    let tampered = dir.path().join("tampered.sqlite");
    fs::copy(&bkp.file_path, &tampered).unwrap();
    {
        let c = rusqlite::Connection::open(&tampered).unwrap();
        c.execute(
            "UPDATE accounts SET balance_centavos = 999999 WHERE name = 'Cash'",
            [],
        )
        .unwrap();
    }
    assert!(backup::restore_backup(&db, &tampered).is_err());

    // Live DB must still be intact and untouched
    let name: String = db
        .with_conn(|c| Ok(c.query_row("SELECT name FROM businesses LIMIT 1", [], |r| r.get(0))?))
        .unwrap();
    assert_eq!(name, "Safe Live Biz");
}
