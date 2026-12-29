# Changelog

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
