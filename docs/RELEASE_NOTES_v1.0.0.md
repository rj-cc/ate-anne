# Ate Anne v1.0.0

First complete offline release of **Ate Anne** for Android (arm64). Requires Android 7.0 (API 24) or newer.

## Highlights
- **Offline-only & private:** Multi-business sales, inventory, and cash-ledger app with no login, no cloud sync, and no `INTERNET` permission.
- **Fast sales with split payments & *sukli*:** Multi-item sales, price overrides, discounts, split payments across Cash/GCash/Maya/Bank, change (*sukli*) from any account, native Android receipt sharing, and full void reversals.
- **Weighted-average inventory costing:** Exact integer-centavo costing, negative-stock protection, one-time starting stock, counted adjustments, damaged/lost write-offs, and low/out-of-stock alerts.
- **Multi-line Stock in & Cash/Bank:** Multi-product Stock in with pro-rata shipping allocation, transfers (with optional transfer fees logged as expenses), balance adjustments, business expenses, and owner withdrawals/contributions kept separate from profit.
- **Dashboard, Reports & CSV Export:** Daily/monthly sales, gross and net profit (*tubo*), net sales by payment method, best sellers, and UTF-8 BOM CSV export saved via Android's file picker.
- **Verified Backup & Restore:** Save single-file backups outside the app via Android's Storage Access Framework with automatic read-back verification, restore from the Backup screen or first-run Welcome screen with validation and an automatic pre-restore safety copy, share backups via Android's share sheet, and check record health anytime.

## Release Artifacts
- `ate-anne-v1.0.0-arm64.apk` — Signed Android arm64 APK (`targetSdk=36`, 16 KB page aligned)
- `ate-anne-v1.0.0-arm64.aab` — Signed Google Play App Bundle (`targetSdk=36`, 16 KB page aligned)
- `ate-anne-v1.0.0-checksums.sha256` — SHA-256 checksums for verification

## Install
Download `ate-anne-v1.0.0-arm64.apk`, open it on your Android device, and allow installation from unknown sources when prompted.
