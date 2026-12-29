#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");

function snakeToCamel(s) {
  return s.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase());
}

const libRs = fs.readFileSync(path.join(root, "src-tauri/src/lib.rs"), "utf8");
const handlerMatch = libRs.match(/tauri::generate_handler!\[([\s\S]*?)\]/);
if (!handlerMatch) {
  console.error("ERROR: Could not find tauri::generate_handler! in src-tauri/src/lib.rs");
  process.exit(1);
}
const registered = new Set();
for (const m of handlerMatch[1].matchAll(/commands::[a-z_]+::([a-z0-9_]+)/g)) {
  registered.add(m[1]);
}

const cmdDir = path.join(root, "src-tauri/src/commands");
const cmdParams = new Map();
for (const file of fs.readdirSync(cmdDir)) {
  if (!file.endsWith(".rs") || file === "mod.rs") continue;
  const src = fs.readFileSync(path.join(cmdDir, file), "utf8");
  const re = /#\[tauri::command\][\s\S]*?pub\s+(?:async\s+)?fn\s+([a-z0-9_]+)\s*\(([\s\S]*?)\)\s*->/g;
  for (const m of src.matchAll(re)) {
    const name = m[1];
    const paramsRaw = m[2];
    const params = [];
    let depth = 0;
    let cur = "";
    for (const ch of paramsRaw) {
      if (ch === "<" || ch === "(") depth++;
      else if (ch === ">" || ch === ")") depth--;
      if (ch === "," && depth === 0) {
        if (cur.trim()) params.push(cur.trim());
        cur = "";
      } else {
        cur += ch;
      }
    }
    if (cur.trim()) params.push(cur.trim());

    const required = new Set();
    const all = new Set();
    for (const p of params) {
      const idx = p.indexOf(":");
      if (idx === -1) continue;
      const pname = p.slice(0, idx).trim();
      const ptype = p.slice(idx + 1).trim();
      if (ptype.includes("State<") || ptype.includes("AppHandle") || ptype.includes("Window")) continue;
      const camel = snakeToCamel(pname);
      all.add(camel);
      if (!ptype.startsWith("Option<")) {
        required.add(camel);
      }
    }
    cmdParams.set(name, { all, required });
  }
}

const ipcDir = path.join(root, "src/ipc");
const errors = [];
let checkedCalls = 0;
for (const file of fs.readdirSync(ipcDir)) {
  if (!file.endsWith(".ts") || file === "client.ts") continue;
  const src = fs.readFileSync(path.join(ipcDir, file), "utf8");
  const re = /invokeCommand(?:<[^>]*>)?\(\s*"([a-z0-9_]+)"(?:\s*,\s*(\{[\s\S]*?\}))?\s*\)/g;
  for (const m of src.matchAll(re)) {
    checkedCalls++;
    const cmd = m[1];
    const objStr = m[2];
    if (!registered.has(cmd)) {
      errors.push(file + ': command "' + cmd + '" is NOT registered in lib.rs generate_handler!');
      continue;
    }
    const spec = cmdParams.get(cmd);
    if (!spec) {
      errors.push(file + ': command "' + cmd + '" signature not found in src-tauri/src/commands/');
      continue;
    }
    const passedKeys = new Set();
    if (objStr) {
      const inner = objStr.slice(1, -1).trim();
      if (inner) {
        let depth = 0;
        let cur = "";
        const parts = [];
        for (const ch of inner) {
          if (ch === "{" || ch === "(" || ch === "[") depth++;
          else if (ch === "}" || ch === ")" || ch === "]") depth--;
          if (ch === "," && depth === 0) {
            if (cur.trim()) parts.push(cur.trim());
            cur = "";
          } else {
            cur += ch;
          }
        }
        if (cur.trim()) parts.push(cur.trim());
        for (const part of parts) {
          const keyMatch = part.match(/^([a-zA-Z0-9_]+)\s*(?::|$)/);
          if (keyMatch) passedKeys.add(keyMatch[1]);
        }
      }
    }
    for (const k of passedKeys) {
      if (!spec.all.has(k)) {
        errors.push(file + ': command "' + cmd + '" passes unknown arg "' + k + '" (expected: ' + [...spec.all].join(", ") + ')');
      }
    }
    for (const req of spec.required) {
      if (!passedKeys.has(req)) {
        errors.push(file + ': command "' + cmd + '" is missing required arg "' + req + '"');
      }
    }
  }
}

if (errors.length > 0) {
  console.error("IPC contract check FAILED:");
  for (const e of errors) console.error("  - " + e);
  process.exit(1);
}

console.log("IPC contract check PASSED: " + checkedCalls + " frontend invoke calls match " + registered.size + " registered Rust commands.");
