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
  <a href="https://github.com/rj-cc/ate-anne/releases/download/v1.0.0/ate-anne-v1.0.0-arm64.apk"><strong>⬇ Download Ate Anne v1.0.0 for Android (APK)</strong></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/rj-cc/ate-anne/releases">All releases</a>
</p>

Ate Anne keeps daily sales, weighted-average inventory cost, Cash/GCash/Maya/Bank balances, expenses, owner draws, and profit (*tubo*) reports on one device—with no accounts, no logins, no cloud sync, and no `INTERNET` permission.

## Features

- **Multiple businesses on one phone** — Isolated books per business (products, accounts, sales, reports), with quick switching and archive/restore.
- **Fast sales with split payments & *sukli*** — Multi-item sales, price overrides, pro-rata order discounts, split payments across Cash/GCash/Maya/Bank, change (*sukli*) from any chosen account, native Android receipt sharing, and full one-tap void reversal.
- **Weighted-average inventory costing** — Exact integer-centavo costing, negative-stock prevention, one-time starting stock, counted stock adjustments, damaged/lost write-offs, and low-stock / out-of-stock alerts.
- **Multi-line Stock in & Cash/Bank ledger** — Buy multiple items in one trip with pro-rata shipping allocation, account-to-account transfers (with optional transfer fees logged as expenses), counted balance adjustments, business expenses, and owner withdrawals/contributions kept separate from business profit.
- **Dashboard, Reports & CSV Export** — Today's sales, monthly sales and net profit (*tubo*), sales by payment method (net of *sukli*, zero double-counting), best sellers, daily/monthly breakdowns, and UTF-8 BOM CSV export via Android's file picker for Excel and Google Sheets.
- **Verified offline Backup, Restore & Record Check** — Single-file backups saved outside the app through Android's Storage Access Framework with automatic read-back verification, restore from the Backup screen or first-run Welcome screen (with validation, automatic safety copy, and rollback), backup sharing, 7-day backup reminder, and a built-in record health check.

## Screenshots

*All screenshots below use fictional sample data ("Kanto Mart").*

| Dashboard | Inventory | Reports | Backup & Integrity |
| :---: | :---: | :---: | :---: |
| <img src="docs/screenshots/dashboard.png" alt="Ate Anne Dashboard" width="210" /> | <img src="docs/screenshots/inventory.png" alt="Ate Anne Inventory" width="210" /> | <img src="docs/screenshots/reports.png" alt="Ate Anne Reports" width="210" /> | <img src="docs/screenshots/backup.png" alt="Ate Anne Backup & Integrity" width="210" /> |

## Releases & Installing on Android

Pre-built signed arm64 APKs and SHA-256 checksums are published on the **[GitHub Releases](https://github.com/rj-cc/ate-anne/releases)** page. Ate Anne requires Android 7.0 (API 24) or newer.

1. Download **[ate-anne-v1.0.0-arm64.apk](https://github.com/rj-cc/ate-anne/releases/download/v1.0.0/ate-anne-v1.0.0-arm64.apk)** (plus [`ate-anne-v1.0.0-checksums.sha256`](https://github.com/rj-cc/ate-anne/releases/download/v1.0.0/ate-anne-v1.0.0-checksums.sha256) if you want to verify the file), or pick a newer version from **[Releases](https://github.com/rj-cc/ate-anne/releases)**.
2. On your Android phone, open the downloaded `.apk` file and allow **Install unknown apps** for your browser or file manager when prompted.
3. Open **Ate Anne** and add your first business (or tap **Restore from backup** to bring in an existing backup). The app starts completely empty—no sample data is preloaded.

### Verifying the download (optional)

```bash
sha256sum -c ate-anne-v1.0.0-checksums.sha256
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
./scripts/set-version.sh 1.0.0 2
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
