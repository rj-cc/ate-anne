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
  async clickTile(label) {
    const ok = await this.eval("(function(){ const tiles = Array.from(document.querySelectorAll('.pos-tile')); const t = tiles.find(el => !el.classList.contains('out-of-stock') && el.innerText.includes(" + JSON.stringify(label) + ")); if (!t) return false; t.click(); return true; })()");
    assert.ok(ok, "Could not find enabled product tile containing: " + label);
    await sleep(160);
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
  await cdp.waitForText("Starting balances");
  await cdp.setInputByLabel("Cash", "15000");
  await cdp.setInputByLabel("GCash", "8000");
  await cdp.setInputByLabel("Maya", "3000");
  await cdp.setInputByLabel("Bank", "22000");
  await cdp.clickButton("Save balances");
  await cdp.waitForText("Today's sales");

  await cdp.clickButton("Kanto Mart ▾");
  await cdp.waitForText("Choose a business");
  await cdp.clickButton("+ Add business");
  await cdp.setInputByLabel("Business name", "Corner Cafe");
  await cdp.clickButton("Create business");
  await cdp.waitForText("Starting balances");
  await cdp.clickButton("Skip (start at ₱0)");
  await cdp.waitForText("Corner Cafe ▾");

  await cdp.clickButton("Corner Cafe ▾");
  await cdp.waitForText("Choose a business");
  await cdp.clickButton("Kanto Mart");
  await cdp.waitForText("Kanto Mart ▾");
  console.log("  [2/10] Two businesses created & switched");

  // 3. Verify starting balances on Cash & Bank
  await cdp.clickButton("More");
  await cdp.clickButton("Cash and Bank");
  const cbInit = await cdp.waitForText("Transfer between accounts");
  assert.ok(cbInit.includes("15,000"), "Cash starting balance should be ₱15,000");
  console.log("  [3/10] Starting account balances verified");

  // 4. Add products & starting stock
  await cdp.clickButton("Inventory");
  await cdp.waitForText("No products yet");
  await cdp.clickButton("+ Add product");
  await cdp.waitForText("Add product");
  await cdp.setInputByLabel("Product name", "Cold Brew Bottle");
  await cdp.setInputByLabel("Selling price", "120");
  await cdp.setInputByLabel("Quantity", "10");
  await cdp.setInputByLabel("Cost / pc", "70");
  await cdp.clickButton("Save & add another");
  await sleep(300);
  await cdp.setInputByLabel("Product name", "Matcha Latte");
  await cdp.setInputByLabel("Selling price", "150");
  await cdp.setInputByLabel("Quantity", "4");
  await cdp.setInputByLabel("Cost / pc", "85");
  await cdp.clickButton("Save & add another");
  await sleep(300);
  await cdp.setInputByLabel("Product name", "Butter Croissant");
  await cdp.setInputByLabel("Selling price", "95");
  await cdp.eval("(function(){ const sheet = document.querySelector('.modal-sheet'); const b = Array.from(sheet.querySelectorAll('button')).find(x => x.innerText.trim() === 'Save'); b.click(); })()");
  await sleep(300);
  await cdp.waitForText("Cold Brew Bottle");
  await cdp.waitForText("Matcha Latte");
  await cdp.waitForText("Butter Croissant");
  console.log("  [4/10] Products & inline starting stock recorded via Save & add another");

  // 5. Multi-line Stock in with shipping
  await cdp.clickButton("+ Stock in");
  await cdp.waitForText("Line total cost");
  await cdp.clickButton("+ Add another product");
  await cdp.eval("(function(){ const setVal = (el, v) => { const proto = el.tagName === \"SELECT\" ? HTMLSelectElement.prototype : HTMLInputElement.prototype; const setter = Object.getOwnPropertyDescriptor(proto, \"value\").set; setter.call(el, v); el.dispatchEvent(new Event(\"input\", { bubbles: true })); el.dispatchEvent(new Event(\"change\", { bubbles: true })); }; const sels = Array.from(document.querySelectorAll(\"select\")); const pickOpt = (sel, txt) => { const o = Array.from(sel.options).find(x => x.text.includes(txt)); if (o) setVal(sel, o.value); }; if (sels[0]) pickOpt(sels[0], \"Cold Brew Bottle\"); if (sels[1]) pickOpt(sels[1], \"Matcha Latte\"); const labels = Array.from(document.querySelectorAll(\"label\")); const qtys = labels.filter(l => l.innerText.includes(\"Quantity\")).map(l => l.querySelector(\"input\")); const costs = labels.filter(l => l.innerText.includes(\"Line total cost\")).map(l => l.querySelector(\"input\")); if (qtys[0]) setVal(qtys[0], \"10\"); if (qtys[1]) setVal(qtys[1], \"2\"); if (costs[0]) setVal(costs[0], \"700\"); if (costs[1]) setVal(costs[1], \"170\"); })()");
  await cdp.setInputByLabel("Shipping fee", "100");
  await cdp.clickButton("Save Stock in");
  await cdp.waitForText("Stock buy #");
  console.log("  [5/10] Multi-line Stock in with shipping verified");

  // 6. Quick Checkout Sale with sukli from GCash + Leaving unfinished sale draft guard
  await cdp.clickButton("Sales");
  await cdp.clickButton("+ Record a sale");
  await cdp.waitForText("Cold Brew Bottle");
  await cdp.clickTile("Cold Brew Bottle");
  await cdp.clickTile("Cold Brew Bottle");
  await cdp.clickTile("Matcha Latte");
  await cdp.screenshot("v120-quick-checkout-412-light.png");
  // Test leaving unfinished sale guard -> Keep draft and leave -> Resume unfinished sale
  await cdp.clickButton("Sales");
  await cdp.waitForText("Leave this unfinished sale?");
  await cdp.clickButton("Keep draft and leave");
  await cdp.waitForText("Resume unfinished sale");
  await cdp.clickButton("Resume unfinished sale");
  await cdp.waitForText("3 items");
  await cdp.clickButton("Checkout");
  await cdp.waitForText("Amount given");
  await cdp.clickButton("₱500");
  await cdp.clickButton("More options");
  await cdp.eval("(function(){ const sel = Array.from(document.querySelectorAll('.modal-sheet select')).find(s => Array.from(s.options).some(o => o.text.includes('GCash'))); const opt = Array.from(sel.options).find(o => o.text.includes('GCash')); sel.value = opt.value; sel.dispatchEvent(new Event('change', { bubbles: true })); })()");
  await sleep(150);
  await cdp.clickButton("Save & view receipt");
  const saleDetText = await cdp.waitForText("Receipt #1");
  assert.ok(saleDetText.includes("Net Cash"), "Sale detail must show Net Cash effect");
  assert.ok(saleDetText.includes("Net GCash"), "Sale detail must show Net GCash sukli effect");
  console.log("  [6/10] Quick Checkout, unfinished-sale draft guard, and GCash sukli verified");

  // 7. Record a second sale via Save & next sale, view it, and VOID it
  await cdp.clickButton("Sales");
  await cdp.clickButton("+ Record a sale");
  await cdp.clickTile("Matcha Latte");
  await cdp.clickButton("Checkout");
  await cdp.waitForText("Amount given");
  await cdp.eval("(function(){ const b = Array.from(document.querySelectorAll('.modal-sheet button.chip')).find(el => el.innerText.trim() === 'GCash'); if (b) b.click(); })()");
  await sleep(120);
  await cdp.clickButton("& next sale");
  await cdp.waitForText("Saved receipt #2");
  await cdp.clickButton("View");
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
  await cdp.eval("(function(){ const sheet = document.querySelector('.modal-sheet'); const b = Array.from(sheet.querySelectorAll('button')).find(x => x.innerText.trim() === 'Save'); b.click(); })()"); await sleep(250);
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
  await cdp.waitForText("Starting balances");
  await cdp.clickButton("Skip (start at ₱0)");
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


  // 11. v1.1.0: opening stock, backdated sale, pending payment (utang), delete product/account
  const back = async () => { await cdp.eval("window.__ateAnneHandleBack && window.__ateAnneHandleBack()"); await sleep(250); };
  await cdp.clickButton("Kanto Mart");
  await cdp.waitForText("Kanto Mart ▾");

  await cdp.clickButton("Inventory");
  await cdp.clickButton("+ Stock in");
  await cdp.waitForText("Opening / initial stock");
  await cdp.clickButton("Opening / initial stock");
  await cdp.waitForText("no money is deducted");
  await cdp.eval("(function(){ const setVal = (el, v) => { const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, \"value\").set; setter.call(el, v); el.dispatchEvent(new Event(\"input\", { bubbles: true })); el.dispatchEvent(new Event(\"change\", { bubbles: true })); }; const labels = Array.from(document.querySelectorAll(\"label\")); setVal(labels.find(l => l.innerText.includes(\"Quantity\")).querySelector(\"input\"), \"5\"); setVal(labels.find(l => l.innerText.includes(\"Line total cost\")).querySelector(\"input\"), \"250\"); })()");
  await cdp.screenshot("v110-opening-stock-in.png");
  await cdp.clickButton("Save opening stock");
  const openDet = await cdp.waitForText("Opening stock (no payment)");
  assert.ok(!openDet.includes("Paid from"), "Opening stock must not say it was paid from an account");
  console.log("  [11a] Opening stock in without payment verified");

  // Backdated credit sale with down payment via Quick Checkout
  await cdp.clickButton("Sales");
  await cdp.clickButton("+ Record a sale");
  await cdp.clickTile("Cold Brew Bottle");
  await cdp.clickTile("Cold Brew Bottle");
  await cdp.clickButton("Checkout");
  await cdp.clickButton("Pending payment (utang)");
  await cdp.setInputByLabel("Customer name", "Aling Nena");
  await cdp.setInputByLabel("Due date", "2027-01-15");
  await cdp.setInputByLabel("Amount paid now", "100");
  await cdp.clickButton("More options");
  await cdp.setInputByLabel("Sale date", "2026-12-01");
  await cdp.screenshot("v110-new-sale-pending.png");
  await cdp.clickButton("Save & view receipt");
  const pendDet = await cdp.waitForText("PENDING PAYMENT");
  assert.ok(pendDet.includes("2026-12-01"), "Backdated sale must show the chosen date");
  assert.ok(pendDet.includes("Aling Nena"), "Credit sale must show the customer");
  assert.ok(pendDet.includes("Still owed"), "Credit sale must show amount owed");

  await back();
  await cdp.clickButton("Pending payments (utang)");
  const pendList = await cdp.waitForText("Total still owed by customers");
  assert.ok(pendList.includes("Aling Nena"), "Pending list groups by customer");
  await cdp.screenshot("v110-pending-payments.png");
  await cdp.clickButton("Receipt #");
  await cdp.waitForText("Collect payment");
  await cdp.clickButton("Collect payment");
  await cdp.waitForText("Partial payments are allowed");
  await cdp.setInputByLabel("Amount received", "50");
  await cdp.clickButton("Save payment");
  await sleep(300);
  await cdp.clickButton("Collect payment");
  await cdp.setInputByLabel("Amount received", "9999");
  await cdp.clickButton("Save payment");
  await cdp.waitForText("more than the remaining balance");
  await cdp.setInputByLabel("Amount received", "90");
  await cdp.clickButton("Save payment");
  await sleep(400);
  await sleep(800);
  const paidDet = await cdp.eval("document.body.innerText");
  assert.ok(/Still owed\s*₱0/.test(paidDet), "Fully collected sale owes nothing: " + paidDet.slice(0, 600));
  assert.ok(paidDet.includes("Collected payments"), "Collections are listed");
  await cdp.screenshot("v110-credit-collected.png");

  await cdp.clickButton("Dashboard");
  const dash2 = await cdp.waitForText("Still owed by customers");
  assert.ok(dash2.includes("Money received today"), "Dashboard separates money received");
  await cdp.screenshot("v110-dashboard.png");
  console.log("  [11b] Backdated credit sale, pending list, partial collection and overpayment guard verified");

  // Delete product
  await cdp.clickButton("Inventory");
  await cdp.clickButton("Butter Croissant");
  await cdp.waitForText("Delete product");
  await cdp.clickButton("Delete product");
  await cdp.waitForText("Delete Butter Croissant?");
  await cdp.screenshot("v110-delete-product.png");
  await cdp.eval("(function(){ const sheet = document.querySelector('.modal-sheet'); const b = Array.from(sheet.querySelectorAll('button')).find(x => x.innerText.trim() === 'Delete product'); b.click(); })()");
  await sleep(400);
  await cdp.clickButton("Inventory");
  const invAfter = await cdp.waitForText("Cold Brew Bottle");
  assert.ok(!invAfter.includes("Butter Croissant"), "Deleted product leaves the inventory list");

  // Delete account: Bank has a balance so it must be refused; a new unused account is removed.
  await cdp.clickButton("More");
  await cdp.clickButton("Cash and Bank");
  await cdp.clickButton("+ Add account");
  await cdp.setInputByLabel("Account name", "Old Wallet");
  await cdp.eval("(function(){ const sheet = document.querySelector('.modal-sheet'); const b = Array.from(sheet.querySelectorAll('button')).find(x => x.innerText.trim() === 'Add account'); b.click(); })()");
  await cdp.waitForText("Old Wallet");
  await cdp.clickButton("Delete an account");
  await cdp.waitForText("Delete an account");
  await cdp.eval("(function(){ const sel = document.querySelector('.modal-sheet select'); const o = Array.from(sel.options).find(x => x.text.includes('Old Wallet')); sel.value = o.value; sel.dispatchEvent(new Event('change', { bubbles: true })); })()");
  await cdp.screenshot("v110-delete-account.png");
  await cdp.clickButton("Delete account");
  await sleep(400);
  const cashAfter = await cdp.eval("document.body.innerText");
  assert.ok(cashAfter.includes("Old Wallet was deleted"), "Account deletion confirmed: " + cashAfter.slice(0, 300));
  await cdp.clickButton("Delete an account");
  await cdp.eval("(function(){ const sel = document.querySelector('.modal-sheet select'); const o = Array.from(sel.options).find(x => x.text.includes('Bank')); sel.value = o.value; sel.dispatchEvent(new Event('change', { bubbles: true })); })()");
  await cdp.clickButton("Delete account");
  await cdp.waitForText("still has a balance");
  await cdp.clickButton("Cancel");
  console.log("  [11c] Product delete and account delete verified");

  // 12. Check for new releases button (desktop preview reports no browser and shows the link)
  await cdp.clickButton("More");
  await cdp.clickButton("Check for new releases");
  await cdp.waitForText("Visit https://github.com/rj-cc/ate-anne/releases");
  await cdp.waitForText("Install the new APK over this app to keep your data.");
  await cdp.eval("document.querySelectorAll('*').forEach(e => { if (e.scrollHeight > e.clientHeight + 5) e.scrollTop = e.scrollHeight; })"); await sleep(200);
  await cdp.screenshot("v110-check-releases.png");
  console.log("  [12] Check for new releases button verified");

  // 13. v1.2.0: Split-payment sale + Quick Checkout screenshot + No-op correction + Full correction (add item + switch to utang)
  await cdp.clickButton("Sales");
  await cdp.clickButton("+ Record a sale");
  await cdp.waitForText("Cold Brew Bottle");
  await cdp.clickTile("Cold Brew Bottle");
  await cdp.clickTile("Cold Brew Bottle");
  await cdp.clickButton("Checkout");
  await cdp.waitForText("Save & view receipt");
  await cdp.screenshot("v120-checkout-sheet-412-light.png");
  // Enable split payment: Cash 100 + GCash 200 (total 240 -> 60 sukli from GCash)
  await cdp.clickButton("More options");
  await cdp.clickButton("Split payment");
  await cdp.eval(`(function(){
    const setVal = (el, v) => {
      const proto = el.tagName === "SELECT" ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, "value").set.call(el, v);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    };
    const sheet = document.querySelector(".modal-sheet");
    const inputs = Array.from(sheet.querySelectorAll("input[inputmode='decimal']"));
    if (inputs[0]) setVal(inputs[0], "100");
    if (inputs[1]) setVal(inputs[1], "200");
    const sels = Array.from(sheet.querySelectorAll("select"));
    const changeSel = sels[sels.length - 1];
    if (changeSel) {
      const gOpt = Array.from(changeSel.options).find(o => o.text.includes("GCash"));
      if (gOpt) setVal(changeSel, gOpt.value);
    }
  })()`);
  await cdp.clickButton("Save & view receipt");
  const splitSaleText = await cdp.waitForText("Net GCash");
  assert.ok(splitSaleText.includes("Net Cash"), "Split sale detail must show Net Cash");
  assert.ok(splitSaleText.includes("Net GCash"), "Split sale detail must show Net GCash sukli");

  // 13a. No-op correction on split-payment sale with GCash sukli must produce ZERO balance & stock changes
  await cdp.clickButton("Correct sale");
  await cdp.waitForText("Correcting receipt #");
  await cdp.clickButton("Review & preview");
  await cdp.waitForText("Preview changes");
  await cdp.setInputByLabel("Reason for correction", "Note only");
  await cdp.clickButton("Preview changes");
  const noopText = await cdp.waitForText("No balance or stock amounts will change");
  assert.ok(noopText.includes("No balance or stock amounts will change"), "Untouched split-payment correction must be a zero-delta no-op");
  await cdp.clickButton("Save correction");
  const afterNoopText = await cdp.waitForText("corrected from #");
  assert.ok(afterNoopText.includes("Net Cash") && afterNoopText.includes("Net GCash"), "Split payments and GCash sukli must survive no-op correction");
  console.log("  [13a] Split-payment + GCash sukli no-op correction verified (zero balance/stock delta)");

  // 13b. Real correction: add product + switch paid -> utang + capture actual preview screenshot
  await cdp.clickButton("Correct sale");
  await cdp.waitForText("Correcting receipt #");
  await cdp.clickTile("Matcha Latte");
  await cdp.clickButton("Review & preview");
  await cdp.waitForText("Pending payment (utang)");
  await cdp.clickButton("Pending payment (utang)");
  await cdp.setInputByLabel("Customer name", "Aling Nena");
  await cdp.setInputByLabel("Reason for correction", "Added Matcha Latte and switched to utang");
  await cdp.clickButton("Preview changes");
  await cdp.waitForText("ACCOUNT BALANCE CHANGES");
  await cdp.waitForText("STOCK CHANGES");
  await cdp.waitForText("UNPAID BALANCE (UTANG)");
  await cdp.eval(`(function(){
    const el = document.querySelector('[data-testid="correction-preview"]');
    if (el) el.scrollIntoView({ behavior: "instant", block: "end" });
  })()`);
  await sleep(200);
  await cdp.screenshot("v120-correction-preview-412-light.png");
  await cdp.clickButton("Save correction");
  const afterUtangText = await cdp.waitForText("Aling Nena");
  assert.ok(afterUtangText.includes("Aling Nena"), "Corrected sale must show utang customer Aling Nena");
  console.log("  [13b] Full sale correction (add item + switch to utang) preview & save verified");

  // Import products from Kanto Mart into Corner Cafe + test Insufficient Funds on Expense
  await cdp.clickButton("Kanto Mart ▾");
  await cdp.waitForText("Choose a business");
  await cdp.clickButton("Corner Cafe");
  await cdp.waitForText("Corner Cafe ▾");
  await cdp.clickButton("Inventory");
  await cdp.clickButton("Import products");
  await cdp.waitForText("Copy from Kanto Mart");
  await cdp.clickButton("Copy from Kanto Mart");
  await cdp.waitForText("Cold Brew Bottle");
  await cdp.clickButton("Import 2 products");
  await cdp.waitForText("Imported 2 product");

  await cdp.clickButton("More");
  await cdp.clickButton("Business expenses");
  await cdp.clickButton("+ Record business expense");
  await cdp.setInputByLabel("Amount", "500");
  await cdp.clickButton("Save expense");
  await cdp.waitForText("Not enough money");
  await cdp.screenshot("v120-insufficient-funds-412-light.png");
  await cdp.clickButton("Add capital to Cash");
  await cdp.clickButton("Save capital");
  await sleep(300);
  await cdp.clickButton("Save expense");
  await cdp.waitForText("₱500");
  console.log("  [13b] Product import & Insufficient funds inline Add capital verified");


  // 14. v1.3.0: Per-kilo products, sell by peso amount (₱100 @ ₱56/kg = 1.786 kg), sell by weight, no-op correction, quick price, spoilage, and Filipino language switch
  await cdp.clickButton("Corner Cafe ▾");
  await cdp.clickButton("Kanto Mart");
  await cdp.waitForText("Kanto Mart ▾");
  await cdp.clickButton("Inventory");
  await cdp.clickButton("+ Add product");
  await cdp.waitForText("How is this sold?");
  await cdp.clickButton("By kilo (kg)");
  await cdp.setInputByLabel("Product name", "Sinandomeng Rice");
  await cdp.setInputByLabel("Selling price per kilo", "56");
  await cdp.setInputByLabel("Quantity (kg)", "10");
  await cdp.eval(`(function(){
    const inp = Array.from(document.querySelectorAll('.modal-sheet label')).find(l => l.innerText.includes('Cost'))?.querySelector('input');
    if (inp) {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(inp, '45');
      inp.dispatchEvent(new Event('input', { bubbles: true }));
    }
  })()`);
  await cdp.clickButton("Save & add another");
  await cdp.waitForText('Added "Sinandomeng Rice"');

  await cdp.setInputByLabel("Product name", "Pork Liempo");
  await cdp.setInputByLabel("Selling price per kilo", "320");
  await cdp.setInputByLabel("Quantity (kg)", "5");
  await cdp.eval(`(function(){
    const inp = Array.from(document.querySelectorAll('.modal-sheet label')).find(l => l.innerText.includes('Cost'))?.querySelector('input');
    if (inp) {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(inp, '260');
      inp.dispatchEvent(new Event('input', { bubbles: true }));
    }
  })()`);
  await cdp.clickButton("Save");
  await cdp.waitForText("Sinandomeng Rice");
  await cdp.waitForText("10.000 kg");

  // Sell Sinandomeng Rice by peso amount: ₱100 @ ₱56/kg = 1.786 kg, exact ₱100
  await cdp.clickButton("Sales");
  await cdp.clickButton("+ Record a sale");
  await cdp.waitForText("Sinandomeng Rice");
  await cdp.clickTile("Sinandomeng Rice");
  await cdp.waitForText("Sell by amount (₱)");
  await cdp.clickButton("Sell by amount (₱)");
  await cdp.clickButton("₱100");
  await cdp.waitForText("1.786 kg");
  await cdp.screenshot("v130-kilo-sale-412-light.png");
  await cdp.clickButton("Add to sale");

  // Also add Pork Liempo by weight: 0.35 kg @ ₱320/kg = ₱112
  await cdp.clickTile("Pork Liempo");
  await cdp.waitForText("Weight (kg)");
  await cdp.setInputByLabel("Weight (kg)", "0.35");
  await cdp.waitForText("₱112");
  await cdp.clickButton("Add to sale");
  await cdp.clickButton("Checkout");
  await cdp.waitForText("₱212");
  await cdp.clickButton("Save & view receipt");
  const kiloRecText = await cdp.waitForText("1.786 kg");
  assert.ok(kiloRecText.includes("0.350 kg"), "Receipt must show 0.350 kg");
  assert.ok(kiloRecText.includes("₱212"), "Receipt total must be exact ₱212");

  // No-op correction on mixed peso-mode + weight-mode kilo sale must change nothing
  await cdp.clickButton("Correct sale");
  await cdp.waitForText("Review & preview correction");
  await cdp.clickButton("Review & preview correction");
  await cdp.waitForText("Preview changes");
  await cdp.clickButton("Preview changes");
  await cdp.waitForText("No balance or stock amounts will change");
  await cdp.clickButton("Save correction");
  await cdp.waitForText("₱212");
  console.log("  [14a] Per-kilo peso-mode (1.786 kg = ₱100), weight-mode (0.350 kg = ₱112), and no-op correction verified");

  // Quick price change from Inventory
  await cdp.clickButton("Inventory");
  await cdp.waitForText("Sinandomeng Rice");
  await cdp.eval(`(function(){
    const rows = Array.from(document.querySelectorAll('.row-btn'));
    const riceRow = rows.find(r => r.innerText.includes('Sinandomeng Rice'));
    const btn = riceRow && Array.from(riceRow.querySelectorAll('button')).find(b => b.innerText.trim() === 'Price');
    if (btn) btn.click();
  })()`);
  await cdp.waitForText("Change selling price");
  await cdp.setInputByLabel("New selling price", "60");
  await cdp.clickButton("Update price");
  await cdp.waitForText("₱60/kg");

  // Spoilage by actual weighed amount on Pork Liempo (4.650 kg -> actual 4.500 kg)
  await cdp.clickButton("Pork Liempo");
  await cdp.waitForText("Spoilage / shrinkage / lost");
  await cdp.clickButton("Spoilage / shrinkage / lost");
  await cdp.clickButton("By actual weighed amount");
  await cdp.setInputByLabel("Actual weight on hand (kg)", "4.5");
  await cdp.clickButton("Trimmed / bones");
  await cdp.clickButton("Record loss");
  await cdp.waitForText("4.500 kg");
  console.log("  [14b] Quick price edit & spoilage by actual weighed amount verified");

  // Language switch to Filipino and back to English
  await cdp.clickButton("More");
  await cdp.waitForText("Filipino");
  await cdp.clickButton("Filipino");
  const filText = await cdp.waitForText("Tahanan");
  assert.ok(filText.includes("Benta") && filText.includes("Paninda"), "Bottom nav must switch to Filipino");
  await cdp.screenshot("v130-filipino-412-light.png");
  await cdp.clickButton("English");
  await cdp.waitForText("Dashboard");
  console.log("  [14c] English / Filipino language switch verified");

  // 15. Filipino mode through the main flows, with screenshots at 412px and 360px
  await cdp.clickButton("Filipino");
  await cdp.waitForText("Tahanan");
  const englishLeft = async (where) => {
    const txt = await cdp.eval("document.body.innerText");
    const bad = ["Today's sales", "This month", "Money received", "Still owed", "Backup reminder", "Balances", "Latest sales",
      "Checkout", "Search product", "Pending payments", "Record a sale", "Appearance", "Theme", "Receipt footer",
      "Low-stock warning", "Settings", "Dashboard", "Inventory", "Reports", "Sales", "New sale", "Add product", "Stock in",
      "Save", "Cancel", "Delete", "Edit", "Amount", "Quantity", "Total", "Customer", "Change", "Paid", "Date"];
    const lines = txt.split("\n").map((l) => l.trim());
    const hits = bad.filter((b) => lines.some((l) => l === b || l.startsWith(b + ":")));
    if (hits.length) throw new Error("English left on " + where + " in Filipino mode: " + hits.join(", ") + "\\n" + txt);
  };
  await cdp.clickButton("Tahanan");
  await cdp.waitForText("Benta ngayong araw");
  await englishLeft("Dashboard");
  await cdp.screenshot("v130-fil-dashboard-412.png");
  await cdp.setViewport(360, 780);
  await cdp.screenshot("v130-fil-dashboard-360.png");
  await cdp.setViewport(412, 860);

  await cdp.clickButton("Bagong benta");
  await cdp.waitForText("Pindutin ang paninda");
  await cdp.clickTile("Sinandomeng Rice");
  await cdp.waitForText("Ayon sa halaga");
  await cdp.clickButton("Ayon sa halaga");
  await cdp.clickButton("₱100");
  await cdp.waitForText("1.667 kg");
  await cdp.screenshot("v130-fil-kilo-sale-412.png");
  await cdp.clickButton("Idagdag sa benta");
  await cdp.clickTile("Cold Brew Bottle");
  await englishLeft("New sale");
  await cdp.clickButton("Bayaran");
  await cdp.waitForText("I-save at tingnan ang resibo");
  await englishLeft("Checkout");
  await cdp.screenshot("v130-fil-checkout-412.png");
  await cdp.setViewport(360, 780);
  await cdp.screenshot("v130-fil-checkout-360.png");
  await cdp.setViewport(412, 860);
  await cdp.clickButton("Benta");
  try { await cdp.waitForText("Manatili", 2000); await cdp.clickButton("Itabi muna ang draft at umalis"); } catch {}

  await cdp.clickButton("Benta");
  await cdp.waitForText("Mga utang");
  await cdp.clickButton("Mga utang");
  await cdp.waitForText("suki");
  await englishLeft("Pending payments");
  await cdp.screenshot("v130-fil-pending-412.png");
  await cdp.setViewport(360, 780);
  await cdp.screenshot("v130-fil-pending-360.png");
  await cdp.setViewport(412, 860);

  await cdp.clickButton("Paninda");
  await cdp.waitForText("Sinandomeng Rice");
  await englishLeft("Inventory");
  await cdp.screenshot("v130-fil-inventory-412.png");

  await cdp.clickButton("Iba pa");
  await cdp.waitForText("Mga setting");
  await cdp.clickButton("Mga setting");
  await cdp.waitForText("Tema");
  await englishLeft("Settings");
  await cdp.screenshot("v130-fil-settings-412.png");
  await cdp.setViewport(360, 780);
  await cdp.screenshot("v130-fil-settings-360.png");
  await cdp.setViewport(412, 860);
  await cdp.clickButton("Tahanan");
  await sleep(300);
  const draftOpen = await cdp.eval("document.body.innerText.includes('Discard sale') || document.body.innerText.includes('Burahin ang benta')");
  if (draftOpen) {
    await cdp.eval("(function(){ const b = Array.from(document.querySelectorAll('button')).find(el => /Discard sale|Burahin ang benta/.test(el.innerText)); if (b) b.click(); return !!b; })()");
    await sleep(250);
  }
  await cdp.clickButton("Iba pa");
  await cdp.clickButton("English");
  await cdp.waitForText("Dashboard");
  console.log("  [15] Filipino mode verified on Dashboard, New sale, kilo sheet, checkout, pending payments, inventory, and settings");

  // Switch back to Kanto Mart for visual pass
  // Visual pass: 360px & 412px light & dark mode screenshots
  if (shotsDir) {
    await cdp.clickButton("Dashboard");
    await sleep(300);
    if (await cdp.eval("document.body.innerText.includes('Discard sale')")) {
      await cdp.clickButton("Discard sale");
      await sleep(250);
      await cdp.clickButton("Dashboard");
    }
    await cdp.waitForText("Today's sales");
    await cdp.setViewport(360, 780);
    await cdp.screenshot("dashboard-360-light.png");

    await cdp.clickButton("More");
    await cdp.clickButton("Business Settings");
    const settingsText = await cdp.waitForText("Version 1.3.0");
    assert.ok(!settingsText.includes("Phase "), "Settings screen must not show Phase badges");
    await cdp.clickButton("Dark");
    await sleep(200);
    await cdp.clickButton("Dashboard");
    await sleep(300);
    await cdp.waitForText("Today's sales");
    await cdp.screenshot("dashboard-360-dark.png");
    await cdp.clickButton("Sales");
    await cdp.clickButton("+ Record a sale");
    await cdp.waitForText("Cold Brew Bottle");
    await cdp.screenshot("quick-checkout-360-dark.png");
    await cdp.clickButton("Dashboard");
    await sleep(300);
    if (await cdp.eval("document.body.innerText.includes('Discard sale')")) {
      await cdp.clickButton("Discard sale");
      await sleep(250);
    }
    await cdp.waitForText("Today's sales");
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
    await cdp.waitForText("Version 1.3.0");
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
    await cdp.waitForText("Version 1.3.0");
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
