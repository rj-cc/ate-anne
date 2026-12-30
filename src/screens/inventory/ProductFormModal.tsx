import { useState, type FormEvent } from "react";
import { ErrorBanner, ModalSheet, formatCentavos } from "../../components/Ui";
import type { Account } from "../../ipc/business";
import { centavosToInput, parseMoneyToCentavos, type Product } from "../../ipc/inventory";
import { useI18n } from "../../i18n";
import { formatQtyForInput, parseKgToGrams, parsePieceQty, type SellMode } from "../../utils/units";

export interface ProductFormData {
  name: string;
  defaultPriceCentavos: number;
  sku?: string;
  categoryName?: string;
  unit?: string;
  sellMode?: SellMode;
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
  const { t } = useI18n();
  const [name, setName] = useState(initial?.name ?? "");
  const [sellMode, setSellMode] = useState<SellMode>(initial?.sellMode ?? "piece");
  const modeLocked = mode === "edit" && Boolean(initial && (initial.stockQty > 0 || initial.openingDone));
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
      ? formatQtyForInput(initial.lowStockThreshold, initial.sellMode ?? "piece")
      : "",
  );
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [localErr, setLocalErr] = useState("");

  const buildPayload = (): ProductFormData | null => {
    setLocalErr("");
    if (!name.trim()) {
      setLocalErr(t("Product name is required."));
      return null;
    }
    const priceCentavos = parseMoneyToCentavos(price);
    if (priceCentavos === null || priceCentavos < 0) {
      setLocalErr(t("Enter a valid selling price (e.g. 150 or 150.50)."));
      return null;
    }
    let threshold: number | null = null;
    if (lowStock.trim() !== "") {
      const parsed = sellMode === "kilo" ? parseKgToGrams(lowStock) : parsePieceQty(lowStock);
      if (parsed === null || parsed < 0) {
        setLocalErr(t("Low-stock warning must be a whole number 0 or higher."));
        return null;
      }
      threshold = parsed;
    }
    let qty: number | undefined;
    let totalCostCentavos: number | undefined;
    if (mode === "create" && qtyStr.trim() !== "") {
      const parsedQty = sellMode === "kilo" ? parseKgToGrams(qtyStr) : parsePieceQty(qtyStr);
      if (parsedQty === null || parsedQty < 0) {
        setLocalErr(t("Starting quantity must be a whole number 0 or higher."));
        return null;
      }
      if (parsedQty > 0) {
        qty = parsedQty;
        const rawCost = parseMoneyToCentavos(costStr || "0");
        if (rawCost === null || rawCost < 0) {
          setLocalErr(t("Enter a valid cost amount."));
          return null;
        }
        totalCostCentavos = costMode === "per_piece" ? (sellMode === "kilo" ? Math.round((rawCost * parsedQty) / 1000) : rawCost * parsedQty) : rawCost;
      }
    }
    return {
      name: name.trim(),
      defaultPriceCentavos: priceCentavos,
      sku: sku.trim() || undefined,
      categoryName: category.trim() || undefined,
      unit: unit.trim() || (sellMode === "kilo" ? "kg" : undefined),
      sellMode,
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
      title={mode === "create" ? t("Add product") : t("Edit product")}
      subtitle={mode === "create" ? t("Name and price are enough — add stock now if you have it.") : undefined}
      onClose={onCancel}
    >
      <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 10 }}>
        <ErrorBanner message={localErr || error} />

        <label className="field-label">
          <span>{t("Product name *")}</span>
          <input
            className="field-input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t("e.g. Sardines 155g")}
            autoFocus
          />
        </label>

        <div>
          <div className="field-label" style={{ marginBottom: 6 }}>{t("How is this sold?")}</div>
          <div style={{ display: "flex", gap: 6 }}>
            <button type="button" className={`chip ${sellMode === "piece" ? "active" : ""}`} style={{ flex: 1 }} disabled={modeLocked} onClick={() => setSellMode("piece")}>{t("By piece")}</button>
            <button type="button" className={`chip ${sellMode === "kilo" ? "active" : ""}`} style={{ flex: 1 }} disabled={modeLocked} onClick={() => setSellMode("kilo")}>{t("By kilo (kg)")}</button>
          </div>
        </div>

        <label className="field-label">
          <span>{sellMode === "kilo" ? t("Selling price per kilo") : t("Selling price")} ({currency}{sellMode === "kilo" ? t("/kg") : ""}) *</span>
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
            <div style={{ fontWeight: 600, fontSize: 13 }}>{t("Initial stock (optional)")}</div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              <label className="field-label">
                <span>{sellMode === "kilo" ? t("Quantity (kg)") : t("Quantity")}</span>
                <input
                  className="field-input"
                  inputMode={sellMode === "kilo" ? "decimal" : "numeric"}
                  value={qtyStr}
                  onChange={(e) => setQtyStr(e.target.value)}
                  placeholder="0"
                />
              </label>
              <label className="field-label">
                <span>{costMode === "per_piece" ? t("Cost / pc ({0})", { "0": currency }) : t("Total cost ({0})", { "0": currency })}</span>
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
                    
                    {t("Per piece")}
                  </button>
                  <button
                    type="button"
                    className={costMode === "total" ? "chip active" : "chip"}
                    onClick={() => setCostMode("total")}
                  >
                    
                    {t("Total cost")}
                  </button>
                </div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className={stockMode === "opening" ? "chip active" : "chip"}
                    onClick={() => setStockMode("opening")}
                  >
                    
                    {t("Already owned (opening)")}
                  </button>
                  <button
                    type="button"
                    className={stockMode === "purchase" ? "chip active" : "chip"}
                    onClick={() => setStockMode("purchase")}
                  >
                    
                    {t("Bought now (deduct money)")}
                  </button>
                </div>
                {stockMode === "purchase" && accounts.length > 0 ? (
                  <label className="field-label">
                    <span>{t("Paid from")}</span>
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
          {showOptional ? t("Hide optional details ▴") : t("More details (category, SKU, unit, low stock) ▾")}
        </button>

        {showOptional ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <label className="field-label">
              <span>{t("Category")}</span>
              <input
                className="field-input"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder={t("e.g. Canned goods")}
              />
            </label>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              <label className="field-label">
                <span>{t("SKU / code")}</span>
                <input
                  className="field-input"
                  value={sku}
                  onChange={(e) => setSku(e.target.value)}
                  placeholder={t("Optional")}
                />
              </label>
              <label className="field-label">
                <span>{t("Unit")}</span>
                <input
                  className="field-input"
                  value={unit}
                  onChange={(e) => setUnit(e.target.value)}
                  placeholder={t("pcs, pack, bottle")}
                />
              </label>
            </div>
            <label className="field-label">
              <span>{t("Low-stock warning at")}</span>
              <input
                className="field-input"
                inputMode="numeric"
                value={lowStock}
                onChange={(e) => setLowStock(e.target.value)}
                placeholder={t("Use business default")}
              />
            </label>
            <label className="field-label">
              <span>{t("Notes")}</span>
              <input
                className="field-input"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={t("Optional note")}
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
              {busy ? t("Saving...") : t("Save & add another")}
            </button>
          ) : null}
          <div className="row-actions">
            <button type="button" className="big-btn" disabled={busy} onClick={onCancel}>
              
              {t("Cancel")}
            </button>
            <button type="submit" className="big-btn primary" disabled={busy}>
              {busy ? t("Saving...") : t("Save")}
            </button>
          </div>
        </div>
      </form>
    </ModalSheet>
  );
}
