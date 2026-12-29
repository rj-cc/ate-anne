import { useState, type FormEvent } from "react";
import { ErrorBanner, ModalSheet } from "../../components/Ui";
import { centavosToInput, parseMoneyToCentavos, type Product } from "../../ipc/inventory";

export interface ProductFormData {
  name: string;
  defaultPriceCentavos: number;
  sku?: string;
  categoryName?: string;
  unit?: string;
  lowStockThreshold?: number | null;
  notes?: string;
}

export function ProductFormModal({
  mode,
  initial,
  busy,
  error,
  onCancel,
  onSubmit,
}: {
  mode: "create" | "edit";
  initial?: Product;
  busy: boolean;
  error: string;
  onCancel: () => void;
  onSubmit: (data: ProductFormData) => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [price, setPrice] = useState(initial ? centavosToInput(initial.defaultPriceCentavos) : "");
  const [showOptional, setShowOptional] = useState(
    Boolean(initial?.sku || initial?.categoryName || initial?.unit || initial?.lowStockThreshold !== null && initial?.lowStockThreshold !== undefined || initial?.notes)
  );
  const [sku, setSku] = useState(initial?.sku ?? "");
  const [category, setCategory] = useState(initial?.categoryName ?? "");
  const [unit, setUnit] = useState(initial?.unit ?? "");
  const [lowStock, setLowStock] = useState(
    initial?.lowStockThreshold !== null && initial?.lowStockThreshold !== undefined
      ? String(initial.lowStockThreshold)
      : ""
  );
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [localErr, setLocalErr] = useState("");

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setLocalErr("");
    const priceCentavos = parseMoneyToCentavos(price);
    if (priceCentavos === null || priceCentavos < 0) {
      setLocalErr("Enter a valid selling price (e.g. 150 or 150.50).");
      return;
    }
    let threshold: number | null = null;
    if (lowStock.trim() !== "") {
      const parsed = Number.parseInt(lowStock.trim(), 10);
      if (Number.isNaN(parsed) || parsed < 0) {
        setLocalErr("Low-stock warning must be a whole number 0 or higher.");
        return;
      }
      threshold = parsed;
    }
    onSubmit({
      name,
      defaultPriceCentavos: priceCentavos,
      sku: sku.trim() || undefined,
      categoryName: category.trim() || undefined,
      unit: unit.trim() || undefined,
      lowStockThreshold: threshold,
      notes: notes.trim() || undefined,
    });
  };

  return (
    <ModalSheet
      title={mode === "create" ? "Add product" : "Edit product"}
      subtitle={
        mode === "create"
          ? "Enter the product name and selling price. You can set starting stock right after."
          : "Update product details."
      }
      onClose={onCancel}
    >
      <form onSubmit={handleSubmit}>
        <label className="field-label">
          Product name
          <input
            className="field-input"
            type="text"
            value={name}
            placeholder="e.g. Iced Coffee"
            autoFocus
            onChange={(e) => setName(e.target.value)}
          />
        </label>

        <label className="field-label">
          Selling price
          <input
            className="field-input"
            type="number"
            min={0}
            step="0.01"
            inputMode="decimal"
            value={price}
            placeholder="0"
            onChange={(e) => setPrice(e.target.value)}
          />
        </label>

        <button
          type="button"
          className="chip"
          style={{ marginTop: 12 }}
          onClick={() => setShowOptional((v) => !v)}
        >
          {showOptional ? "Hide optional details" : "+ Optional details (SKU, category, warning)"}
        </button>

        {showOptional ? (
          <div>
            <label className="field-label">
              Category (optional)
              <input
                className="field-input"
                type="text"
                value={category}
                placeholder="e.g. Drinks"
                onChange={(e) => setCategory(e.target.value)}
              />
            </label>
            <label className="field-label">
              SKU / code (optional)
              <input
                className="field-input"
                type="text"
                value={sku}
                placeholder="e.g. DRK-01"
                onChange={(e) => setSku(e.target.value)}
              />
            </label>
            <label className="field-label">
              Unit (optional)
              <input
                className="field-input"
                type="text"
                value={unit}
                placeholder="e.g. pcs, box, cup"
                onChange={(e) => setUnit(e.target.value)}
              />
            </label>
            <label className="field-label">
              Low-stock warning (pieces, optional)
              <input
                className="field-input"
                type="number"
                min={0}
                step={1}
                inputMode="numeric"
                value={lowStock}
                placeholder="Uses business default if blank"
                onChange={(e) => setLowStock(e.target.value)}
              />
            </label>
            <label className="field-label">
              Notes (optional)
              <input
                className="field-input"
                type="text"
                value={notes}
                placeholder="Any reminder"
                onChange={(e) => setNotes(e.target.value)}
              />
            </label>
          </div>
        ) : null}

        <ErrorBanner message={localErr || error} />

        <div className="row-actions">
          <button type="button" className="big-btn" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="big-btn primary" disabled={busy}>
            {busy ? "Saving..." : mode === "create" ? "Save product" : "Save changes"}
          </button>
        </div>
      </form>
    </ModalSheet>
  );
}
