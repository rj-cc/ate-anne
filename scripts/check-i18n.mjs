#!/usr/bin/env node
// Fails when a visible English UI string in src/**/*.tsx is not wrapped in t(...),
// and when a translation key used by t(...) or by a known label list is missing from src/i18n/fil.ts.
import ts from "typescript";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const files = [];
function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.tsx?$/.test(e.name) && !p.includes("/i18n/")) files.push(p);
  }
}
walk(path.join(root, "src"));

// Internal values that are never shown to the user (screen ids, enum values, modes).
const INTERNAL = new Set([
  "picker", "dashboard", "sales", "pending", "newSale", "saleDetail", "inventory", "productDetail",
  "stockIn", "stockInDetail", "cashBank", "expenses", "ownerMoney", "reports", "more", "businesses",
  "backup", "settings", "create", "edit", "piece", "kilo", "weight", "amount", "lost", "actual",
  "per_kg", "per_piece", "purchase", "opening", "adjust", "damaged", "price", "delete", "transfer",
  "adjust", "deleteAccount", "addAccount", "addCapital", "stock_ins", "posted", "voided", "manual",
  "transfer_fee", "withdrawal", "contribution", "external", "removed", "string", "name", "stock_asc",
  "price_desc", "today", "month", "all", "30d", "true", "system", "light", "dark",
]);
// Brand names and codes that stay the same in every language.
const BRANDS = new Set(["Ate Anne", "PHP", "GCash", "Maya", "Cash", "Bank", "SKU"]);
const TEXT_ATTRS = new Set(["placeholder", "title", "subtitle", "aria-label", "alt", "label", "k", "message", "hint"]);
const TRANSLATED_BY_CALLER = new Set(["Starting stock", "Stock in", "Sale", "Adjustment (+)", "Adjustment (−)", "Damaged / lost", "Void reversal"]);
const TRANSLATED_AT_DISPLAY = new Set(["Something went wrong. Please try again."]);
const hasWords = (s) => /[A-Za-z]{2,}/.test(s);

const problems = [];
const usedKeys = new Map();

function callee(n) {
  if (!ts.isCallExpression(n)) return null;
  const e = n.expression;
  return ts.isIdentifier(e) ? e.text : ts.isPropertyAccessExpression(e) ? e.name.text : null;
}
function insideT(n) {
  let p = n.parent;
  while (p) {
    if (ts.isCallExpression(p) && ["t", "translateError"].includes(callee(p))) return true;
    p = p.parent;
  }
  return false;
}
function isComparison(n) {
  const p = n.parent;
  if (ts.isBinaryExpression(p)) {
    return [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken].includes(p.operatorToken.kind);
  }
  return ts.isCaseClause(p);
}
function report(sf, n, text) {
  const line = sf.getLineAndCharacterOfPosition(n.getStart()).line + 1;
  problems.push(path.relative(root, sf.fileName) + ":" + line + "  untranslated UI text: " + JSON.stringify(text.trim().replace(/\s+/g, " ")));
}
function checkLiteral(sf, n, text) {
  if (!hasWords(text) || INTERNAL.has(text) || BRANDS.has(text) || TRANSLATED_AT_DISPLAY.has(text)) return;
  if (insideT(n) || isComparison(n)) return;
  report(sf, n, text);
}

// Expressions rendered as text: descend through conditionals, &&, ||, ??, parentheses, + pieces, templates.
function scanExpr(sf, n) {
  if (!n) return;
  if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return checkLiteral(sf, n, n.text);
  if (ts.isTemplateExpression(n)) {
    const txt = n.head.text + n.templateSpans.map((s) => s.literal.text).join(" ");
    if (hasWords(txt) && !insideT(n)) report(sf, n, txt);
    for (const s of n.templateSpans) scanExpr(sf, s.expression);
    return;
  }
  if (ts.isConditionalExpression(n)) { scanExpr(sf, n.whenTrue); scanExpr(sf, n.whenFalse); return; }
  if (ts.isBinaryExpression(n)) {
    const k = n.operatorToken.kind;
    if (k === ts.SyntaxKind.AmpersandAmpersandToken) return scanExpr(sf, n.right);
    if ([ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.PlusToken].includes(k)) { scanExpr(sf, n.left); scanExpr(sf, n.right); return; }
    return;
  }
  if (ts.isParenthesizedExpression(n)) return scanExpr(sf, n.expression);
  if (ts.isJsxElement(n) || ts.isJsxFragment(n) || ts.isJsxSelfClosingElement(n)) return scanJsx(sf, n);
  if (ts.isCallExpression(n)) {
    if (["t", "translateError"].includes(callee(n))) return;
    // Callbacks such as list.map(() => <...>) render JSX.
    for (const a of n.arguments) findJsx(sf, a);
    return;
  }
  if (ts.isArrowFunction(n) || ts.isFunctionExpression(n)) return findJsx(sf, n.body);
  if (ts.isArrayLiteralExpression(n)) { for (const el of n.elements) scanExpr(sf, el); return; }
}
function findJsx(sf, n) {
  if (ts.isJsxElement(n) || ts.isJsxFragment(n) || ts.isJsxSelfClosingElement(n)) return scanJsx(sf, n);
  ts.forEachChild(n, (c) => findJsx(sf, c));
}
function scanJsx(sf, node) {
  const kids = ts.isJsxElement(node) ? node.children : ts.isJsxFragment(node) ? node.children : [];
  for (const child of kids) {
    if (ts.isJsxText(child)) {
      if (hasWords(child.text) && !BRANDS.has(child.text.trim())) report(sf, child, child.text);
    } else if (ts.isJsxExpression(child) && child.expression) scanExpr(sf, child.expression);
    else if (ts.isJsxElement(child) || ts.isJsxFragment(child) || ts.isJsxSelfClosingElement(child)) scanJsx(sf, child);
  }
  const opening = ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : null;
  if (!opening) return;
  for (const a of opening.attributes.properties) {
    if (!ts.isJsxAttribute(a) || !a.initializer) continue;
    const name = a.name.getText();
    if (TEXT_ATTRS.has(name)) {
      if (ts.isStringLiteral(a.initializer)) {
        if (hasWords(a.initializer.text) && !BRANDS.has(a.initializer.text)) report(sf, a.initializer, a.initializer.text);
      } else if (ts.isJsxExpression(a.initializer) && a.initializer.expression) scanExpr(sf, a.initializer.expression);
    } else if (ts.isJsxExpression(a.initializer) && a.initializer.expression) {
      findJsx(sf, a.initializer.expression);
    }
  }
}

// Label lists whose strings are shown through t(label) at render time.
const LABEL_LISTS = [];
const dynamicT = [];

for (const f of files) {
  const src = fs.readFileSync(f, "utf8");
  const sf = ts.createSourceFile(f, src, ts.ScriptTarget.Latest, true, f.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const keyVisit = (n) => {
    if (ts.isCallExpression(n) && callee(n) === "t") {
      const a = n.arguments[0];
      if (a && (ts.isStringLiteral(a) || ts.isNoSubstitutionTemplateLiteral(a))) usedKeys.set(a.text, path.relative(root, f));
      else if (a) dynamicT.push(path.relative(root, f) + ":" + (sf.getLineAndCharacterOfPosition(a.getStart()).line + 1) + " t(" + a.getText().slice(0, 40) + ")");
    }
    ts.forEachChild(n, keyVisit);
  };
  keyVisit(sf);
  const visit = (n) => {
    if (false && ts.isCallExpression(n) && callee(n) === "t") {
      const a = n.arguments[0];
      if (a && (ts.isStringLiteral(a) || ts.isNoSubstitutionTemplateLiteral(a))) usedKeys.set(a.text, path.relative(root, f));
      else if (a) dynamicT.push(path.relative(root, f) + ":" + (sf.getLineAndCharacterOfPosition(a.getStart()).line + 1) + " t(" + a.getText().slice(0, 40) + ")");
    }
    if ((ts.isJsxElement(n) || ts.isJsxFragment(n)) && !(ts.isJsxElement(n.parent) || ts.isJsxFragment(n.parent))) {
      scanJsx(sf, n);
      return;
    }
    // User-facing messages stored in state.
    if (ts.isCallExpression(n) && /^set\w*(Err|Error|Msg|Message|Note|Notice)$/.test(callee(n) || "")) {
      for (const a of n.arguments) scanExpr(sf, a);
    }
    // Strings returned as validation errors or labels.
    if (ts.isPropertyAssignment(n) && ts.isIdentifier(n.name) && ["error", "text"].includes(n.name.text) && ts.isStringLiteral(n.initializer)) {
      checkLiteral(sf, n.initializer, n.initializer.text);
    }
    if (ts.isReturnStatement(n) && n.expression && ts.isStringLiteral(n.expression) && /[a-z]/.test(n.expression.text) && /\s|[A-Z]/.test(n.expression.text)) {
      // Label helpers return English keys that callers render with t(...).
      if (!TRANSLATED_BY_CALLER.has(n.expression.text)) checkLiteral(sf, n.expression, n.expression.text);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);

  // Collect labels from list constants: ["id", "Label"] pairs and { label: "..." } (already covered) and reason arrays.
  const labelVisit = (n) => {
    if (ts.isArrayLiteralExpression(n)) {
      for (const el of n.elements) {
        if (ts.isArrayLiteralExpression(el) && el.elements.length === 2 && el.elements.every(ts.isStringLiteral)) {
          LABEL_LISTS.push([el.elements[1].text, path.relative(root, f)]);
        } else if (ts.isStringLiteral(el) && /^[A-Z]/.test(el.text)) {
          LABEL_LISTS.push([el.text, path.relative(root, f)]);
        }
      }
    }
    if (ts.isPropertyAssignment(n) && ts.isIdentifier(n.name) && n.name.text === "label" && ts.isStringLiteral(n.initializer)) {
      LABEL_LISTS.push([n.initializer.text, path.relative(root, f)]);
    }
    ts.forEachChild(n, labelVisit);
  };
  labelVisit(sf);
}

const fil = fs.readFileSync(path.join(root, "src/i18n/fil.ts"), "utf8");
const dict = new Set();
const dictSrc = ts.createSourceFile("fil.ts", fil, ts.ScriptTarget.Latest, true);
const dictVisit = (n) => {
  if (ts.isVariableDeclaration(n) && n.name.getText() === "FIL_DICT" && n.initializer && ts.isObjectLiteralExpression(n.initializer)) {
    for (const p of n.initializer.properties) if (ts.isPropertyAssignment(p) && ts.isStringLiteral(p.name)) dict.add(p.name.text);
  }
  ts.forEachChild(n, dictVisit);
};
dictVisit(dictSrc);

// Screen titles are English keys rendered with t(TITLES[screen]).
{
  const app = fs.readFileSync(path.join(root, "src/App.tsx"), "utf8");
  const start = app.indexOf("const TITLES");
  const block = app.slice(start, app.indexOf("};", start));
  for (const m of block.matchAll(/:\s*"([^"]+)"/g)) LABEL_LISTS.push([m[1], "src/App.tsx TITLES"]);
  const pd = fs.readFileSync(path.join(root, "src/screens/inventory/ProductDetailScreen.tsx"), "utf8");
  const ms = pd.indexOf("function movementLabel");
  const mb = pd.slice(ms, pd.indexOf("\n}", ms));
  for (const m of mb.matchAll(/return "([^"]+)"/g)) LABEL_LISTS.push([m[1], "ProductDetailScreen movementLabel"]);
}

const missing = [];
for (const [k, f] of usedKeys) if (!dict.has(k)) missing.push(f + "  missing Filipino for t(" + JSON.stringify(k) + ")");
for (const [k, f] of LABEL_LISTS) if (!dict.has(k) && !INTERNAL.has(k)) missing.push(f + "  missing Filipino for label " + JSON.stringify(k));

const uniq = [...new Set(problems)];
if (uniq.length || missing.length) {
  for (const p of uniq) console.error(p);
  for (const m of [...new Set(missing)]) console.error(m);
  console.error("i18n check FAILED: " + uniq.length + " unwrapped UI strings, " + new Set(missing).size + " missing keys");
  process.exit(1);
}
console.log("i18n check PASSED: all visible UI strings use t(), and all " + usedKeys.size + " literal keys exist in fil.ts.");
if (process.env.I18N_SHOW_DYNAMIC) console.log(dynamicT.join("\n"));
