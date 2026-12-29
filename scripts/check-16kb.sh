#!/usr/bin/env bash
set -euo pipefail
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$ROOT_DIR/scripts/env.sh"

APK="${1:?Usage: check-16kb.sh <path-to-apk-or-aab>}"
echo "Checking 16 KB alignment for: $APK"

if [[ "$APK" == *.apk ]]; then
  zipalign -c -P 16 4 "$APK"
  echo "zipalign -c -P 16: OK"
fi

TMP_DIR=$(mktemp -d)
trap 'rm -rf "$TMP_DIR"' EXIT
unzip -q "$APK" '*.so' -d "$TMP_DIR"

OBJDUMP="$NDK_HOME/toolchains/llvm/prebuilt/linux-x86_64/bin/llvm-objdump"
FOUND=0
while IFS= read -r -d '' so; do
  FOUND=$((FOUND + 1))
  echo "ELF: ${so#$TMP_DIR/}"
  ALIGN_LINES=$("$OBJDUMP" -p "$so" | grep -E 'LOAD.*align' || true)
  echo "$ALIGN_LINES"
  if echo "$ALIGN_LINES" | grep -vqE 'align 2\*\*(14|15|16)'; then
    echo "ERROR: $so has a LOAD segment not aligned to >= 16 KB!" >&2
    exit 1
  fi
done < <(find "$TMP_DIR" -name '*.so' -print0)

if [ "$FOUND" -eq 0 ]; then
  echo "ERROR: No .so files found in $APK" >&2
  exit 1
fi
echo "All $FOUND native libraries pass 16 KB alignment."
