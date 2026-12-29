#!/usr/bin/env bash
set -euo pipefail
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$ROOT_DIR/scripts/env.sh"
cd "$ROOT_DIR"

pnpm tauri android build --aab --target aarch64 --target armv7
AAB=$(find src-tauri/gen/android/app/build/outputs/bundle -name "*release*.aab" | sort | head -n 1)
jarsigner -verify -verbose -certs "$AAB" >/dev/null
"$ROOT_DIR/scripts/check-16kb.sh" "$AAB"
echo "Verified AAB: $AAB"
