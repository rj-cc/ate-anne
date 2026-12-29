import { useEffect, useState, type FormEvent } from "react";
import { ErrorBanner, KV, Note, SectionLabel, formatCentavos, useSubmitLock } from "../../components/Ui";
import { extractErrorMessage, type Account } from "../../ipc/business";
import { recordStockIn, type StockInDetail } from "../../ipc/finance";
import { getInventoryOverview, parseMoneyToCentavos, type Product } from "../../ipc/inventory";

interface DraftLine {
  key: string;
  productId: number;
  qty: string;
  totalCost: string;
}

export function StockInScreen({
  businessId,
  currency,
  accounts,
  onSaved,
}: {
  businessId: number;
  currency: string;
  accounts: Account[];
  onSaved: (detail: StockInDetail) => void;
}) {
  const [products, setProducts] = useState<Product[]>([]);
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [shipping, setShipping] = useState("");
  const [accountId, setAccountId] = useState<number>(accounts[0]?.id ?? 0);
  const [supplierNote, setSupplierNote] = useState("");
  const [isOpening, setIsOpening] = useState(false);
  const { busy, runLocked } = useSubmitLock();
  const [error, setError] = useState("");

  useEffect(() => {
    void getInventoryOverview(businessId, undefined, "name", false)
      .then((ov) => {
        setProducts(ov.products);
        if (ov.products.length > 0 && lines.length === 0) {
          setLines([{ key: "line-1", productId: ov.products[0].id, qty: "1", totalCost: "" }]);
        }
      })
      .catch((err) => setError(extractErrorMessage(err)));
  }, [businessId]);

  const addLine = () => {
    if (products.length === 0) return;
    setLines((prev) => [
      ...prev,
      { key: "line-" + String(Date.now()) + "-" + String(prev.length), productId: products[0].id, qty: "1", totalCost: "" },
    ]);
  };

  const removeLine = (key: string) => {
    setLines((prev) => prev.filter((l) => l.key !== key));
  };

  const updateLine = (key: string, patch: Partial<DraftLine>) => {
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  };

  const linesTotal = lines.reduce((sum, l) => sum + Math.max(0, parseMoneyToCentavos(l.totalCost) ?? 0), 0);
  const shippingCentavos = Math.max(0, parseMoneyToCentavos(shipping) ?? 0);
  const grandTotal = linesTotal + shippingCentavos;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    if (lines.length === 0) {
      setError("Add at least one product line.");
      return;
    }
    const parsedLines: { productId: number; qty: number; lineAmountCentavos: number }[] = [];
    for (const l of lines) {
      const q = Number.parseInt(l.qty.trim(), 10);
      const amt = parseMoneyToCentavos(l.totalCost);
      if (Number.isNaN(q) || q <= 0) {
        setError("Each line needs a quantity of at least 1.");
        return;
      }
      if (amt === null || amt < 0) {
        setError("Enter a valid cost for each product line.");
        return;
      }
      parsedLines.push({ productId: l.productId, qty: q, lineAmountCentavos: amt });
    }
    await runLocked(async () => { try {
      const saved = await recordStockIn({
        businessId,
        accountId: isOpening ? null : accountId,
        isOpening,
        lines: parsedLines,
        shippingCentavos,
        supplierNote: supplierNote.trim() || undefined,
      });
      onSaved(saved);
    } catch (err) {
      setError(extractErrorMessage(err));
    } });
  };

  return (
    <form className="screen-pad" onSubmit={(e) => void handleSubmit(e)}>
      <Note>
        Record one or more products bought together. The full total (including shipping) is deducted
        once from the chosen account, and shipping is split across items by cost share.
      </Note>
      <SectionLabel>What kind of stock is this?</SectionLabel>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button type="button" className={!isOpening ? "chip active" : "chip"} onClick={() => setIsOpening(false)}>
          New purchase (paid from an account)
        </button>
        <button type="button" className={isOpening ? "chip active" : "chip"} onClick={() => setIsOpening(true)}>
          Opening / initial stock (no payment)
        </button>
      </div>
      {isOpening ? (
        <Note>
          Use this to enter stock your business already had, for example when you start using Ate Anne.
          Stock and its cost are added, but no money is deducted from any account and it is not counted as spending.
        </Note>
      ) : null}
      <ErrorBanner message={error} />

      {products.length === 0 ? (
        <Note>Add products in Inventory first before recording a Stock in.</Note>
      ) : (
        <>
          <SectionLabel>Products bought ({lines.length})</SectionLabel>
          <div className="stack-12">
            {lines.map((l, idx) => (
              <div key={l.key} className="card" style={{ padding: 12 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <strong style={{ fontSize: 14 }}>Item #{idx + 1}</strong>
                  {lines.length > 1 ? (
                    <button type="button" className="chip" onClick={() => removeLine(l.key)}>
                      Remove
                    </button>
                  ) : null}
                </div>
                <label className="field-label">
                  Product
                  <select
                    className="field-input"
                    value={l.productId}
                    onChange={(e) => updateLine(l.key, { productId: Number(e.target.value) })}
                  >
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} (stock: {p.stockQty})
                      </option>
                    ))}
                  </select>
                </label>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                  <label className="field-label">
                    Quantity
                    <input
                      className="field-input"
                      type="number"
                      min={1}
                      step={1}
                      inputMode="numeric"
                      value={l.qty}
                      onChange={(e) => updateLine(l.key, { qty: e.target.value })}
                    />
                  </label>
                  <label className="field-label">
                    Line total cost
                    <input
                      className="field-input"
                      type="number"
                      min={0}
                      step="0.01"
                      inputMode="decimal"
                      value={l.totalCost}
                      placeholder="0"
                      onChange={(e) => updateLine(l.key, { totalCost: e.target.value })}
                    />
                  </label>
                </div>
              </div>
            ))}
          </div>

          <button type="button" className="big-btn" style={{ marginTop: 10 }} onClick={addLine}>
            + Add another product
          </button>

          <label className="field-label">
            Shipping fee (optional, split across items)
            <input
              className="field-input"
              type="number"
              min={0}
              step="0.01"
              inputMode="decimal"
              value={shipping}
              placeholder="0"
              onChange={(e) => setShipping(e.target.value)}
            />
          </label>

          {!isOpening ? (
          <>
          <SectionLabel>Paid from account</SectionLabel>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {accounts.map((a) => (
              <button
                key={a.id}
                type="button"
                className={accountId === a.id ? "chip active" : "chip"}
                onClick={() => setAccountId(a.id)}
              >
                {a.name}
              </button>
            ))}
          </div>
          </>
          ) : null}

          <label className="field-label">
            Supplier or note (optional)
            <input
              className="field-input"
              type="text"
              value={supplierNote}
              placeholder="e.g. Wholesale supplier"
              onChange={(e) => setSupplierNote(e.target.value)}
            />
          </label>

          <SectionLabel>Summary</SectionLabel>
          <div className="card">
            <KV k="Items subtotal" v={formatCentavos(linesTotal, currency)} />
            <KV k="Shipping fee" v={formatCentavos(shippingCentavos, currency)} />
            <KV k={isOpening ? "Total cost added to stock (no payment)" : "Total deducted"} v={formatCentavos(grandTotal, currency)} strong />
          </div>

          <button type="submit" className="big-btn primary" style={{ marginTop: 14 }} disabled={busy}>
            {busy ? "Saving..." : (isOpening ? "Save opening stock · " : "Save Stock in · ") + formatCentavos(grandTotal, currency)}
          </button>
        </>
      )}
    </form>
  );
}
