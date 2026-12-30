import { useState, type FormEvent } from "react";
import { ErrorBanner, ModalSheet, formatCentavos } from "../../components/Ui";
import type { Account } from "../../ipc/business";
import { centavosToInput, parseMoneyToCentavos, type Product } from "../../ipc/inventory";

export interface ProductFormData {
  name: string;
  defaultPriceCentavos: number;
  sku?: string;
  categoryName?: string;
  unit?: string;
  lowStockThreshold?: number | null;
  notes?: string;
  qty?: number;
  totalCostCentavos?: number;
  stockMode?: "opening" | "purchase";
  accountId?: number;
}

export function ProductFormModal({
  mode,
  initial,
  accounts = [],
  currency = "PHP",
  busy,
  error,
  onCancel,
  onSubmit,
}: {
  mode: "create" | "edit";
  initial?: Product;
  accounts?: Account[];
  currency?: string;
  busy: boolean;
  error: string;
  onCancel: () => void;
  onSubmit: (data: ProductFormData, addAnother: boolean) => void | Promise<boolean>;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [price, setPrice] = useState(initial ? centavosToInput(initial.defaultPriceCentavos) : "");
  const [qtyStr, setQtyStr] = useState("");
  const [costStr, setCostStr] = useState("");
  const [costMode, setCostMode] = useState<"per_piece" | "total">("per_piece");
  const [stockMode, setStockMode] = useState<"opening" | "purchase">("opening");
  const defaultCash = accounts.find((a) => a.kind === "cash") ?? accounts[0];
  const [accountId, setAccountId] = useState<number>(defaultCash?.id ?? 0);
  const [showOptional, setShowOptional] = useState(
    Boolean(
      initial?.sku ||
        initial?.categoryName ||
        initial?.unit ||
        (initial?.lowStockThreshold !== null && initial?.lowStockThreshold !== undefined) ||
        initial?.notes,
    ),
  );
  const [sku, setSku] = useState(initial?.sku ?? "");
  const [category, setCategory] = useState(initial?.categoryName ?? "");
  const [unit, setUnit] = useState(initial?.unit ?? "");
  const [lowStock, setLowStock] = useState(
    initial?.lowStockThreshold !== null && initial?.lowStockThreshold !== undefined
      ? String(initial.lowStockThreshold)
      : "",
  );
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [localErr, setLocalErr] = useState("");

  const buildPayload = (): ProductFormData | null => {
    setLocalErr("");
    if (!name.trim()) {
      setLocalErr("Product name is required.");
      return null;
    }
    const priceCentavos = parseMoneyToCentavos(price);
    if (priceCentavos === null || priceCentavos < 0) {
      setLocalErr("Enter a valid selling price (e.g. 150 or 150.50).");
      return null;
    }
    let threshold: number | null = null;
    if (lowStock.trim() !== "") {
      const parsed = Number.parseInt(lowStock.trim(), 10);
      if (Number.isNaN(parsed) || parsed < 0) {
        setLocalErr("Low-stock warning must be a whole number 0 or higher.");
        return null;
      }
      threshold = parsed;
    }
    let qty: number | undefined;
    let totalCostCentavos: number | undefined;
    if (mode === "create" && qtyStr.trim() !== "") {
      const parsedQty = Number.parseInt(qtyStr.trim(), 10);
      if (Number.isNaN(parsedQty) || parsedQty < 0) {
        setLocalErr("Starting quantity must be a whole number 0 or higher.");
        return null;
      }
      if (parsedQty > 0) {
        qty = parsedQty;
        const rawCost = parseMoneyToCentavos(costStr || "0");
        if (rawCost === null || rawCost < 0) {
          setLocalErr("Enter a valid cost amount.");
          return null;
        }
        totalCostCentavos = costMode === "per_piece" ? rawCost * parsedQty : rawCost;
      }
    }
    return {
      name: name.trim(),
      defaultPriceCentavos: priceCentavos,
      sku: sku.trim() || undefined,
      categoryName: category.trim() || undefined,
      unit: unit.trim() || undefined,
      lowStockThreshold: threshold,
      notes: notes.trim() || undefined,
      qty,
      totalCostCentavos,
      stockMode: qty ? stockMode : undefined,
      accountId: qty && stockMode === "purchase" ? accountId : undefined,
    };
  };

  const resetForNext = () => {
    setName("");
    setPrice("");
    setQtyStr("");
    setCostStr("");
    setSku("");
    setNotes("");
    setLocalErr("");
  };

  const triggerSubmit = async (addAnother: boolean) => {
    const payload = buildPayload();
    if (!payload) return;
    const ok = await onSubmit(payload, addAnother);
    if (addAnother && ok !== false) {
      resetForNext();
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void triggerSubmit(false);
  };

  return (
    <ModalSheet
      title={mode === "create" ? "Add product" : "Edit product"}
      subtitle={mode === "create" ? "Name and price are enough — add stock now if you have it." : undefined}
      onClose={onCancel}
    >
      <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 10 }}>
        <ErrorBanner message={localErr || error} />

        <label className="field-label">
          <span>Product name *</span>
          <input
            className="field-input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Sardines 155g"
            autoFocus
          />
        </label>

        <label className="field-label">
          <span>Selling price ({currency}) *</span>
          <input
            className="field-input"
            inputMode="decimal"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            placeholder="0.00"
          />
        </label>

        {mode === "create" ? (
          <div className="card" style={{ padding: 10, display: "flex", flexDirection: "column", gap: 8 }}>
            <div style={{ fontWeight: 600, fontSize: 13 }}>Initial stock (optional)</div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              <label className="field-label">
                <span>Quantity</span>
                <input
                  className="field-input"
                  inputMode="numeric"
                  value={qtyStr}
                  onChange={(e) => setQtyStr(e.target.value)}
                  placeholder="0"
                />
              </label>
              <label className="field-label">
                <span>{costMode === "per_piece" ? `Cost / pc (${currency})` : `Total cost (${currency})`}</span>
                <input
                  className="field-input"
                  inputMode="decimal"
                  value={costStr}
                  onChange={(e) => setCostStr(e.target.value)}
                  placeholder="0.00"
                />
              </label>
            </div>
            {qtyStr.trim() !== "" && Number.parseInt(qtyStr, 10) > 0 ? (
              <>
                <div style={{ display: "flex", gap: 6 }}>
                  <button
                    type="button"
                    className={costMode === "per_piece" ? "chip active" : "chip"}
                    onClick={() => setCostMode("per_piece")}
                  >
                    Per piece
                  </button>
                  <button
                    type="button"
                    className={costMode === "total" ? "chip active" : "chip"}
                    onClick={() => setCostMode("total")}
                  >
                    Total cost
                  </button>
                </div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className={stockMode === "opening" ? "chip active" : "chip"}
                    onClick={() => setStockMode("opening")}
                  >
                    Already owned (opening)
                  </button>
                  <button
                    type="button"
                    className={stockMode === "purchase" ? "chip active" : "chip"}
                    onClick={() => setStockMode("purchase")}
                  >
                    Bought now (deduct money)
                  </button>
                </div>
                {stockMode === "purchase" && accounts.length > 0 ? (
                  <label className="field-label">
                    <span>Paid from</span>
                    <select
                      className="field-input"
                      value={accountId}
                      onChange={(e) => setAccountId(Number(e.target.value))}
                    >
                      {accounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name} ({formatCentavos(a.balanceCentavos, currency)})
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
              </>
            ) : null}
          </div>
        ) : null}

        <button
          type="button"
          className="chip"
          onClick={() => setShowOptional((v) => !v)}
        >
          {showOptional ? "Hide optional details ▴" : "More details (category, SKU, unit, low stock) ▾"}
        </button>

        {showOptional ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <label className="field-label">
              <span>Category</span>
              <input
                className="field-input"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder="e.g. Canned goods"
              />
            </label>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              <label className="field-label">
                <span>SKU / code</span>
                <input
                  className="field-input"
                  value={sku}
                  onChange={(e) => setSku(e.target.value)}
                  placeholder="Optional"
                />
              </label>
              <label className="field-label">
                <span>Unit</span>
                <input
                  className="field-input"
                  value={unit}
                  onChange={(e) => setUnit(e.target.value)}
                  placeholder="pcs, pack, bottle"
                />
              </label>
            </div>
            <label className="field-label">
              <span>Low-stock warning at</span>
              <input
                className="field-input"
                inputMode="numeric"
                value={lowStock}
                onChange={(e) => setLowStock(e.target.value)}
                placeholder="Use business default"
              />
            </label>
            <label className="field-label">
              <span>Notes</span>
              <input
                className="field-input"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Optional note"
              />
            </label>
          </div>
        ) : null}

        <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 4 }}>
          {mode === "create" ? (
            <button
              type="button"
              className="big-btn"
              disabled={busy}
              onClick={() => void triggerSubmit(true)}
            >
              {busy ? "Saving..." : "Save & add another"}
            </button>
          ) : null}
          <div className="row-actions">
            <button type="button" className="big-btn" disabled={busy} onClick={onCancel}>
              Cancel
            </button>
            <button type="submit" className="big-btn primary" disabled={busy}>
              {busy ? "Saving..." : "Save"}
            </button>
          </div>
        </div>
      </form>
    </ModalSheet>
  );
}
