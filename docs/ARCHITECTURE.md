# Ate Anne Architecture

## Stack
- **Shell:** Tauri 2 (Android + Linux desktop preview)
- **Backend / Domain / Storage:** Rust (`rusqlite` 0.43 bundled SQLite + `rusqlite_migration` 2.9)
- **Frontend:** React 19 + TypeScript + Vite

## Core Invariants
1. **Integer centavos everywhere** — All monetary values are stored and calculated as signed 64-bit integers (`Centavos`), never floating-point.
2. **Append-only ledgers** — `money_entries` and `stock_movements` are never updated or deleted. Voids insert linked reversal entries enforced by partial unique indexes (`WHERE reverses_*_id IS NOT NULL`).
3. **Weighted-average costing** — Stock removals use exact floor division with full remainder cleared when stock hits zero, preventing drift and strictly blocking negative stock.
4. **Business isolation** — Every business-owned table carries `business_id` and composite `(business_id, id)` foreign keys so cross-business references are impossible at the database layer.
5. **Offline & zero network permissions** — `AndroidManifest.xml` contains no `INTERNET` permission; all data lives in a single WAL-mode SQLite file with `PRAGMA foreign_keys = ON` and `PRAGMA synchronous = FULL`.
