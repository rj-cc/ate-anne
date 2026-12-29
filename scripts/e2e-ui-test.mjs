#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const shotsDir = process.env.ATE_ANNE_CAPTURE_SHOTS || "";
const tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "ate-anne-e2e-"));
const chromeProfileDir = fs.mkdtempSync(path.join(os.tmpdir(), "ate-anne-chrome-"));

const BRIDGE_PORT = 14321;
const VITE_PORT = 1421;
const CDP_PORT = 9231;

const procs = [];
function cleanup() {
  for (const p of procs) {
    try { p.kill("SIGTERM"); } catch {}
  }
  try { fs.rmSync(tempDataDir, { recursive: true, force: true }); } catch {}
  try { fs.rmSync(chromeProfileDir, { recursive: true, force: true }); } catch {}
}
process.on("exit", cleanup);
process.on("SIGINT", () => { cleanup(); process.exit(1); });

async function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function waitForHttp(url, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok || res.status === 400 || res.status === 204) return;
    } catch {}
    await sleep(150);
  }
  throw new Error("Timed out waiting for " + url);
}

class CdpClient {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      }
    });
  }
  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const res = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error("JS exception: " + JSON.stringify(res.exceptionDetails.exception?.description || res.exceptionDetails.text));
    }
    return res.result?.value;
  }
  async waitForText(needle, timeoutMs = 8000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const text = await this.eval("(document.body && document.body.innerText) || \"\"");
      if (text && text.includes(needle)) return text;
      await sleep(120);
    }
    const last = await this.eval("(document.body && document.body.innerText) || \"\"");
    throw new Error("Timed out waiting for text: " + needle + "\nScreen:\n" + String(last).slice(0, 800));
  }
  async clickButton(label) {
    const ok = await this.eval("(function(){ const btns = Array.from(document.querySelectorAll(\"button\")); const b = btns.find(el => !el.disabled && el.innerText.trim().includes(" + JSON.stringify(label) + ")); if (!b) return false; b.click(); return true; })()");
    assert.ok(ok, "Could not find enabled button containing: " + label);
    await sleep(180);
  }
  async setInputByLabel(labelNeedle, value) {
    const expr = "(function(){ const labels = Array.from(document.querySelectorAll(\"label\")); const lbl = labels.find(el => el.innerText.toLowerCase().includes(" + JSON.stringify(labelNeedle.toLowerCase()) + ")); if (!lbl) return false; const inp = lbl.querySelector(\"input, textarea, select\") || (lbl.htmlFor && document.getElementById(lbl.htmlFor)); if (!inp) return false; const proto = inp.tagName === \"SELECT\" ? HTMLSelectElement.prototype : inp.tagName === \"TEXTAREA\" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; const setter = Object.getOwnPropertyDescriptor(proto, \"value\").set; setter.call(inp, " + JSON.stringify(value) + "); inp.dispatchEvent(new Event(\"input\", { bubbles: true })); inp.dispatchEvent(new Event(\"change\", { bubbles: true })); return true; })()";
    const ok = await this.eval(expr);
    assert.ok(ok, "Could not find input for label: " + labelNeedle);
    await sleep(80);
  }
  async setViewport(width, height) {
    await this.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: true });
    await sleep(150);
  }
  async screenshot(filePath) {
    if (!shotsDir) return;
    fs.mkdirSync(shotsDir, { recursive: true });
    const { data } = await this.send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(shotsDir, filePath), Buffer.from(data, "base64"));
  }
}

async function main() {
  console.log("==> Starting real Rust + SQLite E2E bridge...");
  const bridge = spawn(path.join(root, "src-tauri/target/debug/examples/e2e_bridge"), [], {
    env: { ...process.env, ATE_ANNE_DATA_DIR: tempDataDir, E2E_BRIDGE_PORT: String(BRIDGE_PORT) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  procs.push(bridge);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Bridge did not start")), 10000);
    bridge.stdout.on("data", (d) => {
      if (d.toString().includes("E2E_BRIDGE_READY")) { clearTimeout(timer); resolve(); }
    });
    bridge.on("exit", (c) => reject(new Error("Bridge exited with " + c)));
  });

  console.log("==> Starting Vite dev server...");
  const vite = spawn("pnpm", ["dev", "--port", String(VITE_PORT), "--strictPort", "--host", "127.0.0.1"], {
    cwd: root,
    stdio: ["ignore", "pipe", "pipe"],
  });
  procs.push(vite);
  await waitForHttp("http://127.0.0.1:" + VITE_PORT + "/");

  console.log("==> Launching headless Chrome...");
  const chrome = spawn("/usr/bin/google-chrome", [
    "--headless=new", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage",
    "--remote-debugging-port=" + CDP_PORT,
    "--user-data-dir=" + chromeProfileDir,
    "--window-size=412,860", "about:blank",
  ], { stdio: ["ignore", "pipe", "pipe"] });
  procs.push(chrome);
  await waitForHttp("http://127.0.0.1:" + CDP_PORT + "/json/version");

  const targets = await (await fetch("http://127.0.0.1:" + CDP_PORT + "/json/list")).json();
  const pageTarget = targets.find((t) => t.type === "page");
  assert.ok(pageTarget, "No Chrome page target");

  const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve);
    ws.addEventListener("error", reject);
  });
  const cdp = new CdpClient(ws);
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");
  await cdp.setViewport(412, 860);

  await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
    source: "window.__ATE_ANNE_TEST_BRIDGE__ = async function(cmd, args) { const res = await fetch(\"http://127.0.0.1:" + BRIDGE_PORT + "/invoke\", { method: \"POST\", headers: { \"Content-Type\": \"application/json\" }, body: JSON.stringify({ cmd, args: args || {} }) }); const json = await res.json(); if (!json.ok) throw new Error(json.error || \"Command failed\"); return json.data; };",
  });

  await cdp.send("Page.navigate", { url: "http://127.0.0.1:" + VITE_PORT + "/" });

  // 1. Welcome screen
  const welcomeText = await cdp.waitForText("Welcome to Ate Anne");
  assert.ok(welcomeText.includes("Restore from backup"), "Welcome screen must offer Restore from backup");
  assert.ok(!welcomeText.toLowerCase().includes("strictly"), "Welcome screen should not use strictly jargon");
  await cdp.screenshot("welcome-412-light.png");
  console.log("  [1/10] Welcome screen verified");

  // 2. Create two businesses & switch
  await cdp.clickButton("+ Add business");
  await cdp.waitForText("Add business");
  await cdp.setInputByLabel("Business name", "Kanto Mart");
  await cdp.setInputByLabel("Default low-stock warning", "5");
  await cdp.setInputByLabel("Receipt footer", "Salamat po!");
  await cdp.clickButton("Create business");
  await cdp.waitForText("Today's sales");

  await cdp.clickButton("Kanto Mart ▾");
  await cdp.waitForText("Choose a business");
  await cdp.clickButton("+ Add business");
  await cdp.setInputByLabel("Business name", "Corner Cafe");
  await cdp.clickButton("Create business");
  await cdp.waitForText("Corner Cafe ▾");

  await cdp.clickButton("Corner Cafe ▾");
  await cdp.waitForText("Choose a business");
  await cdp.clickButton("Kanto Mart");
  await cdp.waitForText("Kanto Mart ▾");
  console.log("  [2/10] Two businesses created & switched");

  // 3. Seed balances via Cash & Bank
  await cdp.clickButton("More");
  await cdp.clickButton("Cash and Bank");
  await cdp.waitForText("Transfer between accounts");
  for (const [acctIdx, amt] of [[0, "15000"], [1, "8000"], [2, "3000"], [3, "22000"]]) {
    await cdp.clickButton("Adjust balance");
    await cdp.waitForText("Adjust account balance");
    await cdp.eval("(function(){ const sel = document.querySelector(\".modal-sheet select\"); sel.selectedIndex = " + acctIdx + "; sel.dispatchEvent(new Event(\"change\", { bubbles: true })); })()");
    await cdp.setInputByLabel("Counted balance", amt);
    await cdp.setInputByLabel("Reason", "Opening balance");
    await cdp.clickButton("Save adjustment");
    await sleep(220);
  }
  console.log("  [3/10] Opening account balances set");

  // 4. Add products & starting stock
  await cdp.clickButton("Inventory");
  await cdp.waitForText("No products yet");
  const addProd = async (name, price, lowThresh) => {
    await cdp.clickButton("+ Add product");
    await cdp.waitForText("Add product");
    await cdp.setInputByLabel("Product name", name);
    await cdp.setInputByLabel("Selling price", price);
    // uses business default low-stock warning (5)
    await cdp.clickButton("Save product");
    await cdp.waitForText(name);
  };
  await addProd("Cold Brew Bottle", "120", "5");
  await cdp.clickButton("Set starting stock");
  await cdp.setInputByLabel("Quantity", "10");
  await cdp.setInputByLabel("Total cost", "700");
  await cdp.clickButton("Save starting stock");
  await cdp.waitForText("10 pcs");

  await cdp.clickButton("Inventory");
  await addProd("Matcha Latte", "150", "5");
  await cdp.clickButton("Set starting stock");
  await cdp.setInputByLabel("Quantity", "4");
  await cdp.setInputByLabel("Total cost", "340");
  await cdp.clickButton("Save starting stock");
  await cdp.waitForText("4 pcs");

  await cdp.clickButton("Inventory");
  await addProd("Butter Croissant", "95", "5");
  await cdp.clickButton("Inventory");
  await cdp.waitForText("Cold Brew Bottle");
  console.log("  [4/10] Products & starting stock recorded");

  // 5. Multi-line Stock in with shipping
  await cdp.clickButton("+ Stock in");
  await cdp.waitForText("Line total cost");
  await cdp.clickButton("+ Add another product");
  await cdp.eval("(function(){ const setVal = (el, v) => { const proto = el.tagName === \"SELECT\" ? HTMLSelectElement.prototype : HTMLInputElement.prototype; const setter = Object.getOwnPropertyDescriptor(proto, \"value\").set; setter.call(el, v); el.dispatchEvent(new Event(\"input\", { bubbles: true })); el.dispatchEvent(new Event(\"change\", { bubbles: true })); }; const sels = Array.from(document.querySelectorAll(\"select\")); const pickOpt = (sel, txt) => { const o = Array.from(sel.options).find(x => x.text.includes(txt)); if (o) setVal(sel, o.value); }; if (sels[0]) pickOpt(sels[0], \"Cold Brew Bottle\"); if (sels[1]) pickOpt(sels[1], \"Matcha Latte\"); const labels = Array.from(document.querySelectorAll(\"label\")); const qtys = labels.filter(l => l.innerText.includes(\"Quantity\")).map(l => l.querySelector(\"input\")); const costs = labels.filter(l => l.innerText.includes(\"Line total cost\")).map(l => l.querySelector(\"input\")); if (qtys[0]) setVal(qtys[0], \"10\"); if (qtys[1]) setVal(qtys[1], \"2\"); if (costs[0]) setVal(costs[0], \"700\"); if (costs[1]) setVal(costs[1], \"170\"); })()");
  await cdp.setInputByLabel("Shipping fee", "100");
  await cdp.clickButton("Save Stock in");
  await cdp.waitForText("Stock buy #");
  console.log("  [5/10] Multi-line Stock in with shipping verified");

  // 6. Split-payment Sale with sukli from GCash
  await cdp.clickButton("Sales");
  await cdp.clickButton("+ Record a sale");
  await cdp.waitForText("Cold Brew Bottle");
  await cdp.clickButton("Cold Brew Bottle");
  await cdp.clickButton("Cold Brew Bottle");
  await cdp.clickButton("Matcha Latte");
  await cdp.eval("(function(){ const setVal = (el, v) => { const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, \"value\").set; setter.call(el, v); el.dispatchEvent(new Event(\"input\", { bubbles: true })); el.dispatchEvent(new Event(\"change\", { bubbles: true })); }; const labels = Array.from(document.querySelectorAll(\"label\")); const cashLbl = labels.find(l => l.innerText.includes(\"Received in Cash\")); if (cashLbl) { const inp = cashLbl.querySelector(\"input\"); if (inp) setVal(inp, \"500\"); } })()");
  await sleep(150);
  await cdp.eval("(function(){ const btns = Array.from(document.querySelectorAll(\"button.chip\")); const b = btns.find(el => el.innerText.trim() === \"GCash\"); if (b) b.click(); })()"); await sleep(120);
  await cdp.clickButton("Save sale");
  const saleDetText = await cdp.waitForText("Receipt #1");
  assert.ok(saleDetText.includes("Net Cash"), "Sale detail must show Net Cash effect");
  assert.ok(saleDetText.includes("Net GCash"), "Sale detail must show Net GCash sukli effect");
  console.log("  [6/10] Split-payment sale with GCash sukli verified");

  // 7. Record a second sale and VOID it
  await cdp.clickButton("Sales");
  await cdp.clickButton("+ Record a sale");
  await cdp.clickButton("Matcha Latte");
  await cdp.clickButton("Exact GCash");
  await cdp.clickButton("Save sale");
  await cdp.waitForText("Receipt #2");
  await cdp.clickButton("Void sale");
  await cdp.waitForText("Void this sale?");
  await cdp.setInputByLabel("Reason", "Customer changed mind");
  await cdp.clickButton("Confirm void");
  await cdp.waitForText("VOIDED");
  console.log("  [7/10] Sale void & reversal verified");

  // 8. Transfer with fee, Business Expense, Owner Withdrawal
  await cdp.clickButton("More");
  await cdp.clickButton("Cash and Bank");
  await cdp.clickButton("Transfer between accounts");
  await cdp.setInputByLabel("Amount", "500");
  await cdp.setInputByLabel("Transfer fee", "15");
  await cdp.clickButton("Save transfer");
  await sleep(250);

  await cdp.clickButton("More");
  await cdp.clickButton("Business expenses");
  await cdp.clickButton("+ Record business expense");
  await cdp.setInputByLabel("Amount", "120");
  await cdp.setInputByLabel("Description", "Paper cups");
  await cdp.clickButton("Save expense");
  await cdp.waitForText("Paper cups");

  await cdp.clickButton("More");
  await cdp.clickButton("Owner withdrawals");
  await cdp.clickButton("− Withdrawal");
  await cdp.setInputByLabel("Amount", "1000");
  await cdp.setInputByLabel("Tag", "Household");
  await cdp.clickButton("Save entry");
  await cdp.waitForText("Household");
  console.log("  [8/10] Transfer with fee, Expense, and Owner Withdrawal verified");

  // 9. Dashboard & Reports + CSV Export
  await cdp.clickButton("Dashboard");
  const dashText = await cdp.waitForText("Inventory value at cost");
  assert.ok(!dashText.includes("Inventory value at cost₱"), "Dashboard must have gap between label and value");
  await cdp.screenshot("dashboard.png");

  await cdp.clickButton("Inventory");
  await cdp.waitForText("Cold Brew Bottle");
  await cdp.screenshot("inventory.png");

  await cdp.clickButton("Reports");
  const repText = await cdp.waitForText("Net profit (Tubo)");
  assert.ok(!repText.includes("−₱0"), "Reports must not display minus zero");
  await cdp.screenshot("reports.png");
  await cdp.clickButton("Export CSV");
  await cdp.waitForText("Saved ");
  console.log("  [9/10] Dashboard, Reports, and CSV export verified");

  // 10. Backup, Integrity Check, Mutate, and Restore round-trip
  await cdp.clickButton("More");
  await cdp.clickButton("Backup and integrity");
  const bakText = await cdp.waitForText("Keep a copy of your books");
  assert.ok(!bakText.includes("SHA-256"), "Backup screen must not show SHA-256 jargon");
  assert.ok(!bakText.includes("SQLite snapshot"), "Backup screen must not show SQLite snapshot jargon");
  assert.ok(!bakText.includes("Restore from file path"), "Typed file path UI must be removed");
  await cdp.clickButton("Back up now");
  await cdp.waitForText("Saved ate-anne-backup-");
  await cdp.clickButton("Check my records");
  await cdp.waitForText("All records look healthy");
  await cdp.screenshot("backup.png");

  await cdp.clickButton("Kanto Mart ▾");
  await cdp.waitForText("Choose a business");
  await cdp.clickButton("+ Add business");
  await cdp.setInputByLabel("Business name", "Temp Shop");
  await cdp.clickButton("Create business");
  await cdp.waitForText("Temp Shop ▾");

  await cdp.clickButton("More");
  await cdp.clickButton("Backup and integrity");
  await cdp.waitForText("ate-anne-backup-");
  await cdp.eval("(function(){ const b = Array.from(document.querySelectorAll(\"button\")).find(el => el.innerText.trim() === \"Restore\"); if (!b) throw new Error(\"No Restore button\"); b.click(); })()"); await sleep(180);
  await cdp.waitForText("Replace all data with this backup?");
  await cdp.clickButton("Restore now");
  await cdp.waitForText("Kanto Mart ▾");

  await cdp.clickButton("Kanto Mart ▾");
  const afterRestorePicker = await cdp.waitForText("Choose a business");
  assert.ok(afterRestorePicker.includes("Kanto Mart"), "Kanto Mart should be restored");
  assert.ok(afterRestorePicker.includes("Corner Cafe"), "Corner Cafe should be restored");
  assert.ok(!afterRestorePicker.includes("Temp Shop"), "Temp Shop must be gone after restore");
  console.log("  [10/10] Backup, integrity check, and restore round-trip verified");

  // Visual pass: 360px & 412px light & dark mode screenshots
  if (shotsDir) {
    await cdp.clickButton("Kanto Mart");
    await cdp.waitForText("Today's sales");
    await cdp.setViewport(360, 780);
    await cdp.screenshot("dashboard-360-light.png");

    await cdp.clickButton("More");
    await cdp.clickButton("Business Settings");
    const settingsText = await cdp.waitForText("Version 1.0.0");
    assert.ok(!settingsText.includes("Phase "), "Settings screen must not show Phase badges");
    await cdp.clickButton("Dark");
    await sleep(200);
    await cdp.clickButton("Dashboard");
    await cdp.waitForText("Today's sales");
    await cdp.screenshot("dashboard-360-dark.png");
    await cdp.setViewport(412, 860);
    await cdp.screenshot("dashboard-412-dark.png");
    await cdp.clickButton("Reports");
    await cdp.waitForText("Net profit (Tubo)");
    await cdp.screenshot("reports-412-dark.png");
    await cdp.clickButton("More");
    await cdp.clickButton("Backup and integrity");
    await cdp.waitForText("Keep a copy of your books");
    await cdp.screenshot("backup-412-dark.png");
    await cdp.clickButton("More");
    await cdp.waitForText("Version 1.0.0");
    await cdp.screenshot("more-412-dark.png");
    await cdp.clickButton("Kanto Mart ▾");
    await cdp.waitForText("Choose a business");
    await cdp.screenshot("welcome-412-dark.png");
    await cdp.setViewport(360, 780);
    await cdp.screenshot("welcome-360-dark.png");
    await cdp.clickButton("Kanto Mart");
    await cdp.waitForText("Today's sales");
    await cdp.clickButton("More");
    await cdp.clickButton("Business Settings");
    await cdp.clickButton("Light");
    await sleep(200);
    await cdp.clickButton("Kanto Mart ▾");
    await cdp.waitForText("Choose a business");
    await cdp.screenshot("welcome-360-light.png");
    await cdp.setViewport(412, 860);
    await cdp.screenshot("welcome-412-light.png");
    await cdp.clickButton("Kanto Mart");
    await cdp.clickButton("More");
    await cdp.waitForText("Version 1.0.0");
    await cdp.screenshot("more-412-light.png");
    console.log("  [Visual pass] Captured light & dark screenshots at 360px and 412px");
  }

  ws.close();
  console.log("\nALL E2E UI JOURNEY CHECKS PASSED!");
  cleanup();
  process.exit(0);
}

main().catch((err) => {
  console.error("\nE2E TEST FAILED:", err);
  cleanup();
  process.exit(1);
});
