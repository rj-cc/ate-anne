#!/usr/bin/env node
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, "docs", "screenshots");
const BRIDGE_BIN = path.join(ROOT, "src-tauri", "target", "debug", "examples", "e2e_bridge");
const BRIDGE_PORT = 17930;
const VITE_PORT = 17931;
const CDP_PORT = 17932;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ate-anne-shots-"));
const dbPath = path.join(tmpDir, "ate-anne-demo.sqlite");
const chromeProfile = path.join(tmpDir, "chrome");
const procs = [];

function cleanup() {
  for (const p of procs) { try { p.kill("SIGTERM"); } catch {} }
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
}
process.on("exit", cleanup);

async function waitUrl(url, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { const r = await fetch(url); if (r.ok) return; } catch {}
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error("Timed out waiting for " + url);
}

async function rpc(cmd, args = {}) {
  const body = JSON.stringify({ cmd, args });
  const raw = await new Promise((resolve, reject) => {
    const s = net.connect(BRIDGE_PORT, "127.0.0.1", () => {
      s.write(`POST /invoke HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`);
    });
    const chunks = [];
    s.on("data", c => chunks.push(c));
    s.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    s.on("error", reject);
  });
  const sep = raw.indexOf("\r\n\r\n") >= 0 ? "\r\n\r\n" : "\n\n";
  const json = JSON.parse(raw.slice(raw.indexOf(sep) + sep.length));
  if (!json.ok) throw new Error(cmd + " failed: " + JSON.stringify(json));
  return json.data;
}

class CDP {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map();
    ws.addEventListener("message", ev => {
      const m = JSON.parse(ev.data);
      if (m.id && this.pending.has(m.id)) {
        const { resolve, reject } = this.pending.get(m.id);
        this.pending.delete(m.id);
        m.error ? reject(new Error(m.error.message)) : resolve(m.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expr) {
    const r = await this.send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
    return r.result?.value;
  }
  async waitForText(text, ms = 12000) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const body = await this.eval("document.body.innerText");
      if (body && body.includes(text)) return body;
      await new Promise(r => setTimeout(r, 120));
    }
    throw new Error("Timed out waiting for: " + text);
  }
  async clickButton(text) {
    const ok = await this.eval(`(function(){
      const b = Array.from(document.querySelectorAll('button')).filter(x => !x.disabled && x.offsetParent !== null).find(x => x.innerText.includes(${JSON.stringify(text)}));
      if (!b) return false; b.click(); return true;
    })()`);
    if (!ok) throw new Error("Button not found: " + text);
    await new Promise(r => setTimeout(r, 200));
  }
  async clickTile(text) {
    const ok = await this.eval(`(function(){
      const b = Array.from(document.querySelectorAll('.pos-tile')).find(x => x.innerText.includes(${JSON.stringify(text)}));
      if (!b) return false; b.click(); return true;
    })()`);
    if (!ok) throw new Error("Tile not found: " + text);
    await new Promise(r => setTimeout(r, 200));
  }
  async setInputByLabel(label, val) {
    await this.eval(`(function(){
      const labels = Array.from(document.querySelectorAll('label'));
      const lab = labels.find(l => l.innerText.includes(${JSON.stringify(label)}));
      const inp = lab && lab.querySelector('input, textarea');
      if (!inp) throw new Error('Input not found: ' + ${JSON.stringify(label)});
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(inp, ${JSON.stringify(val)});
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      inp.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await new Promise(r => setTimeout(r, 150));
  }
  async snap(name) {
    await new Promise(r => setTimeout(r, 280));
    const { data } = await this.send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(OUT_DIR, name), Buffer.from(data, "base64"));
    console.log("  captured", name);
  }
}

async function main() {
  const bridge = spawn(BRIDGE_BIN, [], {
    env: { ...process.env, ATE_ANNE_DATA_DIR: tmpDir, E2E_BRIDGE_PORT: String(BRIDGE_PORT) },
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

  // Seed realistic sari-sari / palengke store data via real Rust commands!
  const biz = await rpc("create_business", {
    input: {
      name: "Aling Nena's Sari-Sari",
      currencyCode: "PHP",
      receiptFooter: "Salamat po sa pagbili!",
    },
  });
  const bid = biz.business.id;
  const accts = biz.accounts;
  const cashId = accts.find(a => a.kind === "cash").id;
  const gcashId = accts.find(a => a.name.toLowerCase().includes("gcash")).id;

  // Starting balances
  await rpc("set_starting_balances", { input: { businessId: bid, entries: [{ accountId: cashId, amountCentavos: 850000 }, { accountId: gcashId, amountCentavos: 420000 }] } });

  // Mix of realistic per-kilo palengke items and per-piece sari-sari items
  const items = [
    { name: "Sinandomeng Rice", sellMode: "kilo", unit: "kg", defaultPriceCentavos: 5600, qty: 25000, totalCostCentavos: 112500, lowStockThreshold: 5000 },
    { name: "Pork Liempo", sellMode: "kilo", unit: "kg", defaultPriceCentavos: 32000, qty: 8000, totalCostCentavos: 208000, lowStockThreshold: 2000 },
    { name: "Galunggong", sellMode: "kilo", unit: "kg", defaultPriceCentavos: 22000, qty: 4500, totalCostCentavos: 76500, lowStockThreshold: 1500 },
    { name: "Red Onion", sellMode: "kilo", unit: "kg", defaultPriceCentavos: 14000, qty: 900, totalCostCentavos: 9900, lowStockThreshold: 1000 },
    { name: "Lucky Me Pancit Canton", sellMode: "piece", unit: "pcs", defaultPriceCentavos: 1600, qty: 36, totalCostCentavos: 43200, lowStockThreshold: 10 },
    { name: "Coke Mismo 300ml", sellMode: "piece", unit: "pcs", defaultPriceCentavos: 2200, qty: 24, totalCostCentavos: 38400, lowStockThreshold: 6 },
    { name: "Argentina Corned Beef", sellMode: "piece", unit: "pcs", defaultPriceCentavos: 4200, qty: 4, totalCostCentavos: 13200, lowStockThreshold: 5 },
    { name: "Kopiko Black 3-in-1", sellMode: "piece", unit: "pcs", defaultPriceCentavos: 1000, qty: 40, totalCostCentavos: 28000, lowStockThreshold: 10 },
  ];
  const created = await rpc("create_products_batch", {
    input: {
      businessId: bid,
      items: items.map(it => ({
        name: it.name,
        sellMode: it.sellMode,
        unit: it.unit,
        defaultPriceCentavos: it.defaultPriceCentavos,
        lowStockThreshold: it.lowStockThreshold,
        qty: it.qty,
        totalCostCentavos: it.totalCostCentavos,
        stockKind: "opening",
      })),
    },
  });
  const byName = Object.fromEntries(created.map(p => [p.name, p]));

  // Record realistic sales:
  // 1. Paid Cash mixed kilo + piece sale
  await rpc("record_sale", {
    input: {
      businessId: bid,
      customerName: "Kuya Jun",
      items: [
        { productId: byName["Sinandomeng Rice"].id, qty: 1786, unitPriceCentavos: 5600, lineTotalCentavos: 10000, enteredByAmount: true },
        { productId: byName["Lucky Me Pancit Canton"].id, qty: 4, unitPriceCentavos: 1600 },
        { productId: byName["Coke Mismo 300ml"].id, qty: 2, unitPriceCentavos: 2200 },
      ],
      payments: [{ accountId: cashId, amountCentavos: 20800 }],
    },
  });
  // 2. Paid GCash meat & fish sale
  await rpc("record_sale", {
    input: {
      businessId: bid,
      customerName: "Ate Marites",
      items: [
        { productId: byName["Pork Liempo"].id, qty: 750, unitPriceCentavos: 32000 },
        { productId: byName["Galunggong"].id, qty: 500, unitPriceCentavos: 22000 },
      ],
      payments: [{ accountId: gcashId, amountCentavos: 35000 }],
    },
  });
  // 3. Credit (Utang) sale - Ate Lorna (partial paid)
  await rpc("record_sale", {
    input: {
      businessId: bid,
      customerName: "Ate Lorna",
      isCredit: true,
      items: [
        { productId: byName["Sinandomeng Rice"].id, qty: 3000, unitPriceCentavos: 5600 },
        { productId: byName["Argentina Corned Beef"].id, qty: 2, unitPriceCentavos: 4200 },
        { productId: byName["Kopiko Black 3-in-1"].id, qty: 6, unitPriceCentavos: 1000 },
      ],
      payments: [{ accountId: cashId, amountCentavos: 15000 }],
    },
  });
  // 4. Credit (Utang) sale - Mang Tony (unpaid)
  await rpc("record_sale", {
    input: {
      businessId: bid,
      customerName: "Mang Tony",
      isCredit: true,
      items: [
        { productId: byName["Pork Liempo"].id, qty: 500, unitPriceCentavos: 32000 },
        { productId: byName["Coke Mismo 300ml"].id, qty: 2, unitPriceCentavos: 2200 },
      ],
      payments: [],
    },
  });
  // 5. Business expense (plastic bags & ice)
  await rpc("record_expense", {
    input: { businessId: bid, category: "Packaging & ice", amountCentavos: 8500, accountId: cashId, note: "Sando bags and ice" },
  });

  // Launch Vite & Chrome
  const vite = spawn("pnpm", ["dev", "--port", String(VITE_PORT), "--strictPort", "--host", "127.0.0.1"], {
    cwd: ROOT,
    env: { ...process.env, VITE_E2E_BRIDGE: `http://127.0.0.1:${BRIDGE_PORT}` },
    stdio: "ignore",
  });
  procs.push(vite);
  await waitUrl(`http://127.0.0.1:${VITE_PORT}`);

  const chromeBin = ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find(p => fs.existsSync(p));
  const chrome = spawn(chromeBin, [
    "--headless=new", "--no-sandbox", "--disable-gpu",
    `--remote-debugging-port=${CDP_PORT}`,
    `--user-data-dir=${chromeProfile}`,
    "--window-size=412,860",
    "about:blank",
  ], { stdio: "ignore" });
  procs.push(chrome);
  await waitUrl(`http://127.0.0.1:${CDP_PORT}/json/version`);

  const targets = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
  const ws = new WebSocket(targets[0].webSocketDebuggerUrl);
  await new Promise(r => ws.addEventListener("open", r));
  const cdp = new CDP(ws);
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 412, height: 860, deviceScaleFactor: 2, mobile: true });
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
    source: "window.__ATE_ANNE_TEST_BRIDGE__ = async function(cmd, args) { const res = await fetch(\"http://127.0.0.1:" + BRIDGE_PORT + "/invoke\", { method: \"POST\", headers: { \"Content-Type\": \"application/json\" }, body: JSON.stringify({ cmd, args: args || {} }) }); const json = await res.json(); if (!json.ok) throw new Error(json.error || \"Command failed\"); return json.data; };",
  });
  await cdp.send("Page.navigate", { url: `http://127.0.0.1:${VITE_PORT}/` });

  // App opens straight to active business Dashboard (or picker if none active)
  await cdp.waitForText("Today's sales");
  await cdp.snap("dashboard.png");

  // Pending payments (Sales -> Pending)
  await cdp.clickButton("Sales");
  await cdp.waitForText("Ate Lorna");
  await cdp.clickButton("Pending");
  await cdp.waitForText("Mang Tony");
  await cdp.snap("pending-payments.png");

  // Kilo sale modal flow: New Sale -> Sinandomeng Rice -> Sell by amount ₱100 = 1.786 kg
  await cdp.clickButton("Dashboard");
  await cdp.waitForText("New sale");
  await cdp.clickButton("New sale");
  await cdp.waitForText("Sinandomeng Rice");
  await cdp.clickTile("Sinandomeng Rice");
  await cdp.waitForText("Sell by amount");
  await cdp.clickButton("Sell by amount");
  await cdp.clickButton("₱100");
  await cdp.waitForText("1.786 kg");
  await cdp.snap("kilo-sale.png");

  // Add rice + 2 Coke Mismo -> Quick checkout
  await cdp.clickButton("Add to sale");
  await cdp.clickTile("Coke Mismo 300ml");
  await cdp.clickTile("Coke Mismo 300ml");
  await cdp.clickButton("Checkout");
  await cdp.waitForText("₱144");
  await cdp.snap("quick-checkout.png");

  // Switch to Utang / Pending payment in checkout for new-sale-pending.png
  await cdp.clickButton("Pending payment (utang)");
  await cdp.setInputByLabel("Customer name", "Aling Rosa");
  await cdp.snap("new-sale-pending.png");

  // Discard draft and capture Inventory
  await cdp.clickButton("Inventory");
  try { await cdp.waitForText("Discard", 2000); await cdp.clickButton("Discard"); } catch {}
  await cdp.waitForText("Sinandomeng Rice");
  await cdp.snap("inventory.png");

  // Reports
  await cdp.clickButton("Reports");
  await cdp.waitForText("Gross profit");
  await cdp.snap("reports.png");

  // More -> Backup
  await cdp.clickButton("More");
  await cdp.waitForText("Backup and integrity");
  await cdp.clickButton("Backup and integrity");
  await cdp.waitForText("Restore");
  await cdp.snap("backup.png");

  // Filipino mode screenshot on More screen
  await cdp.clickButton("More");
  await cdp.waitForText("Filipino");
  await cdp.clickButton("Filipino");
  await cdp.waitForText("Tahanan");
  await cdp.snap("filipino-mode.png");

  // Switch back to English
  await cdp.clickButton("English");
  console.log("ALL README SCREENSHOTS CAPTURED!");
  ws.close();
}

main().catch(err => { console.error(err); process.exitCode = 1; }).finally(cleanup);
