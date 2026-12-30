#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT_DIR="${1:-$ROOT_DIR/release-out}"
mkdir -p "$OUT_DIR"

source "$ROOT_DIR/scripts/env.sh"

VERSION="$(node -p "require('$ROOT_DIR/package.json').version")"
echo "==> Building Ate Anne v${VERSION} release artifacts..."

cd "$ROOT_DIR"
node scripts/check-ipc-contract.mjs
node scripts/test-money-parsing.mjs
node scripts/check-i18n.mjs
pnpm build

echo "==> Running Rust checks & tests..."
(cd "$ROOT_DIR/src-tauri" && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test)

echo "==> Building signed arm64 release APK..."
pnpm tauri android build --apk --target aarch64

APK_SRC="$ROOT_DIR/src-tauri/gen/android/app/build/outputs/apk/universal/release/app-universal-release.apk"
if [ ! -f "$APK_SRC" ]; then
  APK_SRC="$(find "$ROOT_DIR/src-tauri/gen/android/app/build/outputs/apk" -name "*release*.apk" | head -n 1)"
fi
if [ -z "$APK_SRC" ] || [ ! -f "$APK_SRC" ]; then
  echo "ERROR: Signed release APK not found!" >&2
  exit 1
fi

APK_DEST="$OUT_DIR/ate-anne-v${VERSION}-arm64.apk"
cp "$APK_SRC" "$APK_DEST"

echo "==> Verifying APK signature..."
"$ANDROID_BUILD_TOOLS/apksigner" verify --verbose --print-certs "$APK_DEST"

echo "==> Verifying APK manifest (label, targetSdk=36, no INTERNET permission)..."
BADGING="$("$ANDROID_BUILD_TOOLS/aapt2" dump badging "$APK_DEST")"
echo "$BADGING" | grep -E "package:|sdkVersion:|targetSdkVersion:|application-label:"
if echo "$BADGING" | grep -q "android.permission.INTERNET"; then
  echo "ERROR: Unexpected INTERNET permission found in release APK!" >&2
  exit 1
fi

echo "==> Verifying 16 KB page alignment (zipalign + ELF LOAD segments)..."
"$ROOT_DIR/scripts/check-16kb.sh" "$APK_DEST"

echo "==> Building signed Android App Bundle (AAB) for Google Play..."
pnpm tauri android build --aab --target aarch64

AAB_SRC="$(find "$ROOT_DIR/src-tauri/gen/android/app/build/outputs/bundle" -name "*release*.aab" | head -n 1)"
if [ -z "$AAB_SRC" ] || [ ! -f "$AAB_SRC" ]; then
  echo "ERROR: Signed release AAB not found!" >&2
  exit 1
fi
AAB_DEST="$OUT_DIR/ate-anne-v${VERSION}-arm64.aab"
cp "$AAB_SRC" "$AAB_DEST"

echo "==> Verifying AAB signature & 16 KB alignment..."
jarsigner -verify "$AAB_DEST" >/dev/null
"$ROOT_DIR/scripts/check-16kb.sh" "$AAB_DEST"

echo "==> Generating SHA-256 checksums..."
(cd "$OUT_DIR" && sha256sum "$(basename "$APK_DEST")" "$(basename "$AAB_DEST")" > "ate-anne-v${VERSION}-checksums.sha256")

echo "==> Done! Release artifacts in $OUT_DIR:"
ls -lh "$APK_DEST" "$AAB_DEST" "$OUT_DIR/ate-anne-v${VERSION}-checksums.sha256"
cat "$OUT_DIR/ate-anne-v${VERSION}-checksums.sha256"
