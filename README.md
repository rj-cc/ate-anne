<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo-dark.png" />
    <img src="docs/logo-light.png" alt="Ate Anne" width="360" />
  </picture>
</p>

<p align="center">
  <strong>Offline-only multi-business sales, inventory, and cash-ledger Android app built with Rust and SQLite.</strong>
</p>

<p align="center">
  <a href="https://github.com/rj-cc/ate-anne/releases/download/v1.3.0/ate-anne-v1.3.0-arm64.apk"><strong>⬇ Download Ate Anne v1.3.0 for Android (APK)</strong></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/rj-cc/ate-anne/releases">All releases</a>
</p>

Ate Anne keeps daily sales, weighted-average inventory cost, Cash/GCash/Maya/Bank balances, expenses, owner draws, and profit (*tubo*) reports on one device—with no accounts, no logins, no cloud sync, and no `INTERNET` permission.

## Features

- **Per-kilo goods (by weight or exact peso amount)** — Sell any product by piece or by kilo (stored internally as integer grams; pieces and kilos are never mixed in totals). Ring up kilo items either by weight (`0.350 kg`) or by exact peso amount (e.g. `₱100` of Sinandomeng Rice at `₱56/kg` → `1.786 kg`, charging an exact `₱100` that survives receipts, corrections, voids, and reports). Stock in accepts kg with cost per kg or total cost.
- **Quick selling-price edit & spoilage/weight-loss tracking** — Update a product's selling price right from Inventory or New Sale while seeing average cost and estimated margin (future sales only; single-sale one-off overrides stay intact). Record spoilage, trimming/bones, weight loss, or count differences either by lost weight or by actual weighed amount on hand, counted as a loss.
- **English / Filipino language switch** — Switch between English (default) and natural everyday Filipino on first run or anytime on the More screen and Settings, covering all screens and user-facing error messages without translating your business data.
- **Default low-stock warnings for new businesses** — New businesses automatically start with sensible low-stock thresholds (`5 pcs` for piece goods, `1 kg` for kilo goods), while existing businesses keep their current settings unchanged.
- **Multiple businesses on one phone** — Isolated books per business (products, accounts, sales, reports), with quick switching and archive/restore.
- **Quick Checkout & unfinished-sale protection** — 2-column product grid sorted by most frequently sold, sticky checkout bar, quick cash buttons (Exact, ₱100, ₱200, ₱500, ₱1,000), one-tap **Save & next sale** with shareable receipt toast, and an unfinished-sale guard (Stay / Keep draft / Discard) when leaving mid-sale.
- **Optional fingerprint lock** — Lock the app screen on Android with your fingerprint (with your phone's own screen lock as fallback) and hide app-switcher previews. Stored locally on the phone; never locks you out if backups are restored.
- **Balance protection & faster product setup** — Optional starting balances when creating a business, insufficient-funds checks on purchases, expenses, withdrawals, transfers, and *sukli* with inline **Add capital** recovery, inline initial stock and **Save & add another** when adding products, batch product entry, **+ New product** inside Stock in, and product import/export across businesses or backups.
- **Atomic corrections with live preview** — Fix mistakes on posted sales, individual *utang* collections, stock-ins, expenses, transfers, and owner entries by previewing exact account, stock, and *utang* changes first. Replaces the original cleanly without double-counting reports.
- **Fast sales with split payments & *sukli*** — Multi-item sales, price overrides, pro-rata order discounts, split payments across Cash/GCash/Maya/Bank, change (*sukli*) from any chosen account, native Android receipt sharing, and full one-tap void reversal.
- **Weighted-average inventory costing** — Exact integer-centavo costing, negative-stock prevention, one-time starting stock, counted stock adjustments, damaged/lost write-offs, and low-stock / out-of-stock alerts.
- **Multi-line Stock in & Cash/Bank ledger** — Buy multiple items in one trip with pro-rata shipping allocation, account-to-account transfers (with optional transfer fees logged as expenses), counted balance adjustments, business expenses, and owner withdrawals/contributions kept separate from business profit.
- **Dashboard, Reports & CSV Export** — Today's sales, monthly sales and net profit (*tubo*), sales by payment method (net of *sukli*, zero double-counting), best sellers, daily/monthly breakdowns, and UTF-8 BOM CSV export via Android's file picker for Excel and Google Sheets.
- **Opening / initial stock** — In Stock in, choose **Opening / initial stock (no payment)** to enter stock your business already had. Stock and its cost are added (and used for average cost and profit), but no money leaves any account and it is not counted as spending. Works for multi-product stock in, and is labeled in history, reports, CSV, and backups.
- **Sale date** — Record a sale on the day it happened, even if you enter it later. The date defaults to today; earlier dates are allowed and future dates are not. Reports, history, and the dashboard use the chosen date.
- **Pending payments (*utang*)** — Record a sale whose payment is still pending: enter the customer name (with suggestions from earlier customers), an optional due date and note, and an optional partial down payment. Stock is deducted at the sale time and only money actually received enters an account. **Pending payments (utang)** on the Sales screen lists unpaid sales grouped by customer with totals. Collect later into any account, in full or in parts; payments above the remaining balance are refused. Voiding the sale reverses its down payment and collections.
- **Delete products and accounts** — Delete a product with confirmation (you are warned if stock remains). A product with no history is removed; one with history is hidden while past sales and reports keep its name, and its name can be used again. Delete an account, including defaults like Bank: unused accounts are removed, used accounts with a zero balance are hidden while history keeps their name, and an account with a balance must be transferred or settled first. At least one account always stays.
- **Check for new releases** — A button on the More screen, next to the installed version, opens the GitHub releases page in your browser. The app itself makes no network check and still has no `INTERNET` permission.
- **Verified offline Backup, Restore & Record Check** — Single-file backups saved outside the app through Android's Storage Access Framework with automatic read-back verification, restore from the Backup screen or first-run Welcome screen (with validation, automatic safety copy, and rollback), backup sharing, 7-day backup reminder, and a built-in record health check.

## Screenshots

*All screenshots below use fictional sample data ("Aling Nena's Sari-Sari") showing a mix of piece and per-kilo goods in v1.3.0.*

| Dashboard | Sell by kilo (₱100 = 1.786 kg) | Inventory (pcs & kg) | Pending payments (utang) |
| :---: | :---: | :---: | :---: |
| <img src="docs/screenshots/dashboard.png" alt="Ate Anne Dashboard" width="200" /> | <img src="docs/screenshots/kilo-sale.png" alt="Ate Anne per-kilo sale by peso amount" width="200" /> | <img src="docs/screenshots/inventory.png" alt="Ate Anne Inventory with piece and kilo items" width="200" /> | <img src="docs/screenshots/pending-payments.png" alt="Ate Anne Pending payments" width="200" /> |

| New sale (utang) | Reports | Backup & Integrity | Filipino mode |
| :---: | :---: | :---: | :---: |
| <img src="docs/screenshots/new-sale-pending.png" alt="Ate Anne new sale with pending payment" width="200" /> | <img src="docs/screenshots/reports.png" alt="Ate Anne Reports" width="200" /> | <img src="docs/screenshots/backup.png" alt="Ate Anne Backup & Integrity" width="200" /> | <img src="docs/screenshots/filipino-mode.png" alt="Ate Anne in Filipino language mode" width="200" /> |

## Releases & Installing on Android

Pre-built signed arm64 APKs and SHA-256 checksums are published on the **[GitHub Releases](https://github.com/rj-cc/ate-anne/releases)** page. Ate Anne requires Android 7.0 (API 24) or newer.

1. Download **[ate-anne-v1.3.0-arm64.apk](https://github.com/rj-cc/ate-anne/releases/download/v1.3.0/ate-anne-v1.3.0-arm64.apk)** (plus [`ate-anne-v1.3.0-checksums.sha256`](https://github.com/rj-cc/ate-anne/releases/download/v1.3.0/ate-anne-v1.3.0-checksums.sha256) if you want to verify the file), or pick a newer version from **[Releases](https://github.com/rj-cc/ate-anne/releases)**.
2. On your Android phone, open the downloaded `.apk` file and allow **Install unknown apps** for your browser or file manager when prompted.
3. Open **Ate Anne** and add your first business (or tap **Restore from backup** to bring in an existing backup). The app starts completely empty—no sample data is preloaded.

### Updating from v1.0.0, v1.1.0, or v1.2.0

Install the new APK **over** the installed app. Do **not** uninstall first: uninstalling (or clearing the app's storage) erases the records kept inside the app. Your existing data is upgraded automatically (schema migration `0004_v1_3`), and backups from v1.0.0, v1.1.0, and v1.2.0 can all be restored cleanly into v1.3.0. It is still wise to save a backup before updating. To see whether a newer version exists, tap **Check for new releases** on the More screen.

### Verifying the download (optional)

```bash
sha256sum -c ate-anne-v1.3.0-checksums.sha256
```

## Building from Source

### Prerequisites

- **Rust** (stable, with `aarch64-linux-android` target)
- **Node.js** + **pnpm**
- **Java 21 (OpenJDK)**
- **Android SDK** (`platforms;android-36`, `build-tools;36.1.0`, `ndk;29.0.14206865`)

### Development & Tests

```bash
pnpm install
pnpm run check:ipc
pnpm run test:money
pnpm build
cd src-tauri && cargo test
```

### Signed Release APK & Play AAB

Configure your signing keystore outside the repository (see [docs/BUILD.md](docs/BUILD.md)), then run:

```bash
export ATE_ANNE_KEYSTORE_PROPERTIES=/path/to/keystore.properties
./scripts/set-version.sh 1.3.0 1003000
./scripts/release.sh ./release-out
```

`scripts/release.sh` runs the IPC contract check, money parsing tests, `pnpm build`, `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`, builds the signed arm64 APK and AAB, verifies signatures (`apksigner` / `jarsigner`), checks `targetSdk=36` and absence of `INTERNET` permission (`aapt2`), verifies 16 KB page alignment (`zipalign` + `llvm-objdump`), and writes SHA-256 checksums.

## Documentation

- [Architecture & Ledger Invariants](docs/ARCHITECTURE.md)
- [Build, Signing & Release Guide](docs/BUILD.md)
- [Play Store Listing & Privacy Policy](docs/play-store/PRIVACY_POLICY.md)
- [Changelog](CHANGELOG.md)
- [Third-Party Notices](THIRD_PARTY_NOTICES.md)

## License

Ate Anne is released under the [MIT License](LICENSE). Third-party components and their licenses are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
