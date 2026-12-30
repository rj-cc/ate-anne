# Changelog

## [1.3.0] - 2026-12-30
### Added
- **Per-kilo goods (by weight or exact peso amount)**: products can be sold by piece or by kilo (`sell_mode`, stored internally as integer grams; schema migration `0004_v1_3.sql`). Existing products remain pieces. Every screen, report, receipt, CSV export, and integrity check keeps pieces and kilos separate (never adding grams and pieces into one total).
- **Sell by weight or exact peso amount**: in New Sale, tap any kilo product to enter either weight in kg (e.g. `0.350 kg`) or an exact peso amount (e.g. `₱100` at `₱56/kg` → `1.786 kg`, charging an exact `₱100` that survives receipts, corrections, no-op corrections, voids, and reports). Stock in accepts kg with cost per kg or total cost.
- **Quick selling-price edit**: update any product's selling price directly from Inventory or New Sale while seeing average cost and estimated margin. Applies only to future sales; single-sale one-off price overrides continue to work as before.
- **Spoilage, trimming & weight-loss recording**: record losses with quick reason chips (Spoiled, Trimmed / bones, Dried out / weight loss, Counts differ, Damaged / broken, Lost / missing) either by lost weight/count or by actual weighed amount on hand, valued at average cost and counted as a loss.
- **English / Filipino language switch**: switch between English (default) and natural everyday Filipino on the first-run Welcome screen, More screen, and Business Settings, translating all screens and user-facing errors while leaving user business data untouched.
- **Default low-stock warnings for new businesses**: newly created businesses default to `5 pcs` for piece products and `1 kg` (`1000 g`) for kilo products. Existing businesses keep their existing settings unchanged.

### Fixed
- **Backup restore compatibility across versions**: logical content digest and integrity check now match the backup's own schema version (`user_version` 1, 2, 3, or 4), so real v1.0.0, v1.1.0, and v1.2.0 SQLite backups restore cleanly into v1.3.0 without false digest rejections.

## [1.2.0] - 2026-12-30
### Added
- **Optional fingerprint lock** on Android (More → Privacy → Fingerprint lock): unlocks via Android BiometricPrompt with automatic phone screen lock (PIN/pattern/password) fallback across API 24–36, re-locks after 1 minute in the background, and hides the app switcher preview. Stored in device-local preferences (never in SQLite backups).
- **Starting balances & funds checks**: optional starting-balances prompt right after creating a business; structured insufficient-funds guard on purchased stock-in, expenses, owner withdrawals, transfers (amount + fee), and sale *sukli* outflows, with inline **Add capital**, **Use another account**, and **Already owned (opening stock)** recovery without losing the form. Negative-balance warning banners on Dashboard and Cash & Bank, plus warn-only negative-balance alerts before plain voids.
- **Faster product setup & product import/export**: optional starting quantity & cost (per piece or total, opening or purchase) and **Save & add another** right inside Add product (returning to Inventory list instead of detail); **Add several** atomic batch product creation; **+ New product** inside Stock in; exportable product list (`.ateanne-products.json`) and **Import products** from another business, backup file, or product list file (skipping duplicates by SKU or normalized name, with optional opening stock copy).
- **Quick Checkout & unfinished-sale guard**: 2-column product tile grid sorted by most frequently sold (paged 40 at a time), sticky bottom Checkout bar, quick cash buttons (Exact, ₱100–₱1,000), collapsible More options (split payments, *sukli* account, discount, sale date, note), **Save & next sale** with share toast, and a **Stay / Keep draft / Discard** dialog when leaving an unfinished sale (with a **Resume unfinished sale** banner on Sales).
- **Atomic corrections with dry-run preview**: **Correct** flow on posted sales, individual *utang* collections (edit or cancel one payment), stock-ins (metadata/payment-only edits allowed even after stock is sold; unit cost changes blocked on sold stock), expenses, transfers (including automatic transfer-fee expenses), and owner entries. Previews run the exact backend logic in a rolled-back transaction before saving, link original and replacement receipts without double-counting reports, and hide replaced sales by default (with a "Show replaced sales" toggle).
### Changed
- Version 1.2.0 (versionCode 1002000). Database schema v3 upgrades v1.0.0 and v1.1.0 databases in place with an automatic pre-upgrade safety copy in `backups/` and backfills `credit_payments.money_entry_id`. v1.0.0 and v1.1.0 backups remain restorable.

## [1.1.0] - 2026-12-29
### Added
- Opening / initial stock option in Stock in (including multi-product stock in): adds stock and cost without deducting money from any account and without counting as spending. Labeled "Opening stock (no payment)" in details and CSV; excluded from stock-buy spending in reports.
- Optional sale date when recording a sale, defaulting to today. Past dates are allowed, future dates are rejected. History is ordered by the sale date.
- Pending payment (*utang*) sales: customer name with suggestions from earlier customers, optional note and due date, optional partial down payment, and backdating. Stock is deducted at sale time; only received money enters accounts.
- Pending payments list on the Sales screen, grouped by customer with totals, and collection of later payments (full or partial) into a chosen account, with overpayment refused. Voiding a credit sale reverses its down payment and collections.
- Dashboard shows money received today and this month separately from the total still owed by customers. Reports show money received, credit sales, and the amount still owed on them.
- Sales CSV adds payment status, customer, due date, paid, and balance columns; new "Collected pending payments" CSV export.
- Delete product with confirmation and a warning when stock remains: removed if unused, hidden if it has history.
- Delete account with confirmation, including default accounts: removed if unused, hidden if used with a zero balance, refused while it has a balance or if it is the last account. Names of hidden accounts can be used again.
- "Check for new releases" button on the More screen that opens the GitHub releases page in the device's browser, with a hint to install updates over the app. No in-app network check; still no `INTERNET` permission.
### Changed
- Version 1.1.0 (versionCode 1001000). Database schema v2 upgrades v1.0.0 data in place; v1.0.0 backups remain restorable.

## [1.0.0] - 2026-12-29
### Added
- Multi-business offline sales, inventory, and cash-ledger management with composite-FK business isolation.
- Weighted-average inventory costing in integer centavos with negative-stock prevention, starting stock, adjustments, and damaged/lost write-offs.
- Multi-item sales with split payments, *sukli* from any account, native Android receipt sharing, and atomic void reversals.
- Multi-line Stock in with pro-rata shipping allocation, Cash & Bank transfers with fee tracking, balance adjustments, business expenses, and owner withdrawals/contributions.
- Dashboard, Profit (*tubo*) Reports, Best Sellers, net Payment Method breakdown, and UTF-8 BOM CSV export through Android's Storage Access Framework.
- Verified Backup & Restore via Android's Storage Access Framework (including first-run restore on the Welcome screen), standalone content verification, automatic pre-restore safety copy with rollback, FileProvider backup sharing, 7-day backup reminder, and record health check.
- Android hardware back button navigation, Android 15+ edge-to-edge/keyboard inset handling (`targetSdk=36`), synchronous double-tap protection, and 16 KB page-aligned signed arm64 APK & Play AAB builds.
