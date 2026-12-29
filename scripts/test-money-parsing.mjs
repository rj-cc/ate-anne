#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Verify parseMoneyToCentavos behavior matching src/ipc/inventory.ts
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const invTs = fs.readFileSync(path.resolve(__dirname, "../src/ipc/inventory.ts"), "utf8");
const fnMatch = invTs.match(/export function parseMoneyToCentavos\(raw: string\): number \| null \{([\s\S]*?)\n\}/);
assert.ok(fnMatch, "parseMoneyToCentavos not found in src/ipc/inventory.ts");
const parseMoneyToCentavos = new Function("raw", fnMatch[1]);

assert.equal(parseMoneyToCentavos(""), 0);
assert.equal(parseMoneyToCentavos("   "), 0);
assert.equal(parseMoneyToCentavos("0"), 0);
assert.equal(parseMoneyToCentavos("150"), 15000);
assert.equal(parseMoneyToCentavos("150.5"), 15050);
assert.equal(parseMoneyToCentavos("150.50"), 15050);
assert.equal(parseMoneyToCentavos("1,250.75"), 125075);
assert.equal(parseMoneyToCentavos("₱2,500.05"), 250005);
assert.equal(parseMoneyToCentavos("-50"), -5000);
assert.equal(parseMoneyToCentavos("abc"), null);
assert.equal(parseMoneyToCentavos("12.345"), null);
assert.equal(parseMoneyToCentavos("12.3.4"), null);
console.log("Money parsing tests PASSED (12 assertions).");
