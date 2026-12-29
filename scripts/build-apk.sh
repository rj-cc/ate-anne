#!/usr/bin/env bash
set -euo pipefail
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$ROOT_DIR/scripts/env.sh"
cd "$ROOT_DIR"

pnpm tauri android build --apk --target aarch64
APK=$(find src-tauri/gen/android/app/build/outputs/apk -name "*release*.apk" | sort | head -n 1)
apksigner verify --print-certs "$APK"
"$ROOT_DIR/scripts/check-16kb.sh" "$APK"
echo "Verified APK: $APK"
