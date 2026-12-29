#!/usr/bin/env bash
set -euo pipefail
if [ "$#" -ne 2 ]; then
  echo "Usage: $0 <versionName> <versionCode>" >&2
  exit 1
fi
VERSION_NAME="$1"
VERSION_CODE="$2"
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
node -e '
const fs = require("fs");
const [root, vName, vCode] = process.argv.slice(1);
for (const rel of ["package.json", "src-tauri/tauri.conf.json"]) {
  const p = root + "/" + rel;
  const obj = JSON.parse(fs.readFileSync(p, "utf8"));
  obj.version = vName;
  fs.writeFileSync(p, JSON.stringify(obj, null, 2) + "\n");
}
const cargoPath = root + "/src-tauri/Cargo.toml";
let cargo = fs.readFileSync(cargoPath, "utf8");
cargo = cargo.replace(/^version = ".*"$/m, "version = \"" + vName + "\"");
fs.writeFileSync(cargoPath, cargo);
const propsPath = root + "/src-tauri/gen/android/app/tauri.properties";
if (fs.existsSync(propsPath)) {
  let props = fs.readFileSync(propsPath, "utf8");
  props = props.replace(/^tauri\.android\.versionCode=.*$/m, "tauri.android.versionCode=" + vCode);
  props = props.replace(/^tauri\.android\.versionName=.*$/m, "tauri.android.versionName=" + vName);
  fs.writeFileSync(propsPath, props);
}
' "$ROOT_DIR" "$VERSION_NAME" "$VERSION_CODE"
echo "Set versionName=$VERSION_NAME, versionCode=$VERSION_CODE"
