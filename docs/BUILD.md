# Build, Signing & Release Guide

## Toolchain
- Java 21 (OpenJDK)
- Android SDK: `platforms;android-36`, `build-tools;36.1.0`, `ndk;29.0.14206865`
- Rust stable with `aarch64-linux-android` target (and `armv7-linux-androideabi` for 32-bit Play AABs if desired)
- Node.js 20+ and `pnpm`

Configure `JAVA_HOME` and `ANDROID_HOME` (or source `scripts/env.sh`, which respects existing environment variables and defaults to `$HOME/Android/Sdk`).

## Signing Keystore (Kept Outside Git)
Store your upload keystore and `keystore.properties` outside the repository with `chmod 600`, and either place `keystore.properties` at `src-tauri/gen/android/keystore.properties` (git-ignored) or point `ATE_ANNE_KEYSTORE_PROPERTIES` to it:

```properties
storeFile=/path/to/your/ate-anne-upload.jks
keyAlias=ateanne
storePassword=<your-store-password>
keyPassword=<your-key-password>
```

Never commit `*.jks` or `keystore.properties` to git.

## Running Checks & Tests
```bash
pnpm install
pnpm run check:ipc
pnpm run test:money
pnpm build
(cd src-tauri && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test)
```

To run the automated end-to-end UI test against the real Rust + SQLite backend (requires Google Chrome):
```bash
(cd src-tauri && cargo build --example e2e_bridge)
pnpm run test:e2e
```

## Building a Verified Release
```bash
export ATE_ANNE_KEYSTORE_PROPERTIES=/path/to/keystore.properties
./scripts/set-version.sh 1.0.0 2
./scripts/release.sh ./release-out
```

This produces:
- Signed arm64 APK (`ate-anne-vX.Y.Z-arm64.apk`) verified with `apksigner`, `aapt2` (`targetSdk=36`, no `INTERNET` permission), `zipalign -c -P 16`, and `llvm-objdump` (16 KB ELF LOAD alignment).
- Signed Google Play App Bundle (`ate-anne-vX.Y.Z-arm64.aab`) verified with `jarsigner` and 16 KB alignment.
- `ate-anne-vX.Y.Z-checksums.sha256`.
