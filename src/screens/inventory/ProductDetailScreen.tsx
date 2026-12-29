import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ErrorBanner, KV, ModalSheet, Note, SectionLabel, formatCentavos, useSubmitLock } from "../../components/Ui";
import { extractErrorMessage } from "../../ipc/business";
import {
  adjustStock,
  archiveProduct,
  deleteProduct,
  getProductDetail,
  parseMoneyToCentavos,
  recordDamagedLost,
  restoreProduct,
  setOpeningStock,
  updateProduct,
  type ProductDetail,
} from "../../ipc/inventory";
import { ProductFormModal, type ProductFormData } from "./ProductFormModal";

type ActiveModal = "opening" | "adjust" | "damaged" | "edit" | "delete" | null;

function movementLabel(t: string): string {
  switch (t) {
    case "opening": return "Starting stock";
    case "stock_in": return "Stock in";
    case "sale": return "Sale";
    case "adjustment_in": return "Adjustment (+)";
    case "adjustment_out": return "Adjustment (−)";
    case "damaged_lost": return "Damaged / lost";
    case "reversal": return "Void reversal";
    default: return t;
  }
}

export function ProductDetailScreen({
  businessId,
  productId,
  currency,
  onDeleted,
}: {
  businessId: number;
  productId: number;
  currency: string;
  onDeleted?: () => void;
}) {
  const [detail, setDetail] = useState<ProductDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const { busy, runLocked } = useSubmitLock();
  const [error, setError] = useState("");

  const [modal, setModal] = useState<ActiveModal>(null);
  const [deleteError, setDeleteError] = useState("");

  const handleDelete = async () => {
    await runLocked(async () => {
      setDeleteError("");
      try {
        await deleteProduct(businessId, productId);
        setModal(null);
        onDeleted?.();
      } catch (err) {
        setDeleteError(extractErrorMessage(err));
      }
    });
  };

  const [modalError, setModalError] = useState("");

  // Form states
  const [openQty, setOpenQty] = useState("");
  const [openCost, setOpenCost] = useState("");
  const [adjCounted, setAdjCounted] = useState("");
  const [adjUnitCost, setAdjUnitCost] = useState("");
  const [adjReason, setAdjReason] = useState("");
  const [dmgQty, setDmgQty] = useState("1");
  const [dmgReason, setDmgReason] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await getProductDetail(businessId, productId);
      setDetail(data);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [businessId, productId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleOpening = async (e: FormEvent) => {
    e.preventDefault();
    setModalError("");
    const qty = Number.parseInt(openQty.trim(), 10);
    const totalCost = parseMoneyToCentavos(openCost);
    if (Number.isNaN(qty) || qty < 0) {
      setModalError("Enter a whole number 0 or higher.");
      return;
    }
    if (totalCost === null || totalCost < 0) {
      setModalError("Enter a valid total cost (e.g. 600).");
      return;
    }
    await runLocked(async () => {
    try {
      const next = await setOpeningStock({
        businessId,
        productId,
        qty,
        totalCostCentavos: totalCost,
      });
      setDetail(next);
      setModal(null);
    } catch (err) {
      setModalError(extractErrorMessage(err));
    }
    });
  };

  const handleAdjust = async (e: FormEvent) => {
    e.preventDefault();
    setModalError("");
    const counted = Number.parseInt(adjCounted.trim(), 10);
    if (Number.isNaN(counted) || counted < 0) {
      setModalError("Enter the actual counted quantity (0 or higher).");
      return;
    }
    let unitCost: number | null = null;
    if (adjUnitCost.trim() !== "") {
      const parsed = parseMoneyToCentavos(adjUnitCost);
      if (parsed === null || parsed < 0) {
        setModalError("Enter a valid unit cost.");
        return;
      }
      unitCost = parsed;
    }
    await runLocked(async () => {
    try {
      const next = await adjustStock({
        businessId,
        productId,
        countedQty: counted,
        addedUnitCostCentavos: unitCost,
        reason: adjReason,
      });
      setDetail(next);
      setModal(null);
    } catch (err) {
      setModalError(extractErrorMessage(err));
    }
    });
  };

  const handleDamaged = async (e: FormEvent) => {
    e.preventDefault();
    setModalError("");
    const qty = Number.parseInt(dmgQty.trim(), 10);
    if (Number.isNaN(qty) || qty <= 0) {
      setModalError("Enter how many pieces were damaged or lost.");
      return;
    }
    await runLocked(async () => {
    try {
      const next = await recordDamagedLost({
        businessId,
        productId,
        qty,
        reason: dmgReason,
      });
      setDetail(next);
      setModal(null);
    } catch (err) {
      setModalError(extractErrorMessage(err));
    }
    });
  };

  const handleEdit = async (data: ProductFormData) => {
    await runLocked(async () => {
    setModalError("");
    try {
      await updateProduct({ businessId, productId, ...data });
      await load();
      setModal(null);
    } catch (err) {
      setModalError(extractErrorMessage(err));
    }
    });
  };

  const handleToggleArchive = async () => {
    if (!detail) return;
    await runLocked(async () => {
    setError("");
    try {
      if (detail.product.archivedAt) {
        await restoreProduct(businessId, productId);
      } else {
        await archiveProduct(businessId, productId);
      }
      await load();
    } catch (err) {
      setError(extractErrorMessage(err));
    }
    });
  };

  if (loading) {
    return <div className="screen-pad muted">Loading product...</div>;
  }
  if (!detail) {
    return (
      <div className="screen-pad">
        <ErrorBanner message={error || "Product not found."} />
      </div>
    );
  }

  const p = detail.product;

  return (
    <div className="screen-pad">
      <ErrorBanner message={error} />

      <div style={{ fontSize: 22, fontWeight: 700, marginBottom: 4 }}>{p.name}</div>
      {p.archivedAt ? <Note>This product is archived.</Note> : null}

      {!p.openingDone && !p.archivedAt ? (
        <div style={{ marginTop: 10 }}>
          <Note>
            Starting stock has not been set yet. Enter your current stock count and total cost once
            so low-stock warnings and profit (tubo) stay accurate.
          </Note>
          <button
            type="button"
            className="big-btn primary"
            onClick={() => {
              setModalError("");
              setOpenQty("");
              setOpenCost("");
              setModal("opening");
            }}
          >
            Set starting stock
          </button>
        </div>
      ) : null}

      <SectionLabel>Stock &amp; pricing</SectionLabel>
      <div className="card">
        <KV k="Selling price" v={formatCentavos(p.defaultPriceCentavos, currency)} strong />
        <KV k="Stock on hand" v={String(p.stockQty) + " " + (p.unit || "pcs")} strong />
        <KV k="Average unit cost" v={formatCentavos(p.avgCostCentavos, currency)} />
        <KV k="Stock value (at cost)" v={formatCentavos(p.stockValueCentavos, currency)} />
        {p.categoryName ? <KV k="Category" v={p.categoryName} /> : null}
        {p.sku ? <KV k="SKU" v={p.sku} /> : null}
        {p.lowStockThreshold !== null ? (
          <KV k="Low-stock warning" v={String(p.lowStockThreshold) + " pcs"} />
        ) : null}
        {p.notes ? <KV k="Notes" v={p.notes} /> : null}
      </div>

      {!p.archivedAt ? (
        <div className="stack" style={{ marginTop: 14 }}>
          <button
            type="button"
            className="big-btn"
            onClick={() => {
              setModalError("");
              setAdjCounted(String(p.stockQty));
              setAdjUnitCost("");
              setAdjReason("");
              setModal("adjust");
            }}
          >
            Adjust stock (physical count)
          </button>
          <button
            type="button"
            className="big-btn"
            onClick={() => {
              setModalError("");
              setDmgQty("1");
              setDmgReason("");
              setModal("damaged");
            }}
          >
            Record damaged or lost
          </button>
          <button
            type="button"
            className="big-btn"
            onClick={() => {
              setModalError("");
              setModal("edit");
            }}
          >
            Edit product
          </button>
        </div>
      ) : null}

      <div style={{ marginTop: 10 }}>
        <button
          type="button"
          className={p.archivedAt ? "big-btn primary" : "big-btn danger"}
          disabled={busy}
          onClick={() => void handleToggleArchive()}
        >
          {p.archivedAt ? "Restore product" : "Archive product"}
        </button>
      </div>

      <div style={{ marginTop: 10 }}>
        <button
          type="button"
          className="big-btn danger"
          disabled={busy}
          onClick={() => {
            setDeleteError("");
            setModal("delete");
          }}
        >
          Delete product
        </button>
      </div>

      {modal === "delete" ? (
        <ModalSheet
          title={"Delete " + p.name + "?"}
          subtitle="The product will disappear from lists and pickers. Past sales and reports keep its name."
          onClose={() => setModal(null)}
        >
          {p.stockQty > 0 ? (
            <Note>
              This product still has {p.stockQty} in stock (value {formatCentavos(p.stockValueCentavos, currency)}).
              Deleting it removes that stock from your inventory.
            </Note>
          ) : null}
          <ErrorBanner message={deleteError} />
          <div className="row-actions">
            <button type="button" className="big-btn" onClick={() => setModal(null)} disabled={busy}>
              Cancel
            </button>
            <button type="button" className="big-btn danger" onClick={() => void handleDelete()} disabled={busy}>
              {busy ? "Deleting..." : "Delete product"}
            </button>
          </div>
        </ModalSheet>
      ) : null}

      <SectionLabel>Stock movement history ({detail.movements.length})</SectionLabel>
      {detail.movements.length === 0 ? (
        <Note>No stock movements recorded yet.</Note>
      ) : (
        <div className="card">
          {detail.movements.map((m) => (
            <div key={m.id} className="row-btn static">
              <div>
                <div style={{ fontWeight: 600 }}>{movementLabel(m.movementType)}</div>
                <div className="muted">
                  {m.localDate}
                  {m.note ? " · " + m.note : ""}
                </div>
              </div>
              <div style={{ textAlign: "right" }}>
                <div style={{ fontWeight: 600 }}>
                  {m.qtyDelta > 0 ? "+" + String(m.qtyDelta) : String(m.qtyDelta)} pcs
                </div>
                <div className="muted">
                  {formatCentavos(m.valueDeltaCentavos, currency)} · {m.qtyAfter} left
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {modal === "opening" ? (
        <ModalSheet
          title="Set starting stock"
          subtitle="One-time starting count and total cost for this product."
          onClose={() => setModal(null)}
        >
          <form onSubmit={(e) => void handleOpening(e)}>
            <label className="field-label">
              Quantity on hand (whole pieces)
              <input
                className="field-input"
                type="number"
                min={0}
                step={1}
                inputMode="numeric"
                value={openQty}
                placeholder="e.g. 20"
                autoFocus
                onChange={(e) => setOpenQty(e.target.value)}
              />
            </label>
            <label className="field-label">
              Total cost of this starting stock
              <input
                className="field-input"
                type="number"
                min={0}
                step="0.01"
                inputMode="decimal"
                value={openCost}
                placeholder="e.g. 1200"
                onChange={(e) => setOpenCost(e.target.value)}
              />
            </label>
            <ErrorBanner message={modalError} />
            <div className="row-actions">
              <button type="button" className="big-btn" onClick={() => setModal(null)} disabled={busy}>
                Cancel
              </button>
              <button type="submit" className="big-btn primary" disabled={busy}>
                {busy ? "Saving..." : "Save starting stock"}
              </button>
            </div>
          </form>
        </ModalSheet>
      ) : null}

      {modal === "adjust" ? (
        <ModalSheet
          title="Adjust stock"
          subtitle={"Current stock is " + String(p.stockQty) + ". Enter the actual counted quantity."}
          onClose={() => setModal(null)}
        >
          <form onSubmit={(e) => void handleAdjust(e)}>
            <label className="field-label">
              Actual counted quantity
              <input
                className="field-input"
                type="number"
                min={0}
                step={1}
                inputMode="numeric"
                value={adjCounted}
                autoFocus
                onChange={(e) => setAdjCounted(e.target.value)}
              />
            </label>
            <label className="field-label">
              Unit cost for added pieces (optional)
              <input
                className="field-input"
                type="number"
                min={0}
                step="0.01"
                inputMode="decimal"
                value={adjUnitCost}
                placeholder="Uses current average cost if blank"
                onChange={(e) => setAdjUnitCost(e.target.value)}
              />
            </label>
            <label className="field-label">
              Reason (required)
              <input
                className="field-input"
                type="text"
                value={adjReason}
                placeholder="e.g. Physical count"
                onChange={(e) => setAdjReason(e.target.value)}
              />
            </label>
            <ErrorBanner message={modalError} />
            <div className="row-actions">
              <button type="button" className="big-btn" onClick={() => setModal(null)} disabled={busy}>
                Cancel
              </button>
              <button type="submit" className="big-btn primary" disabled={busy}>
                {busy ? "Saving..." : "Save adjustment"}
              </button>
            </div>
          </form>
        </ModalSheet>
      ) : null}

      {modal === "damaged" ? (
        <ModalSheet
          title="Record damaged or lost"
          subtitle="Removes stock at its current average cost and logs it as a loss."
          onClose={() => setModal(null)}
        >
          <form onSubmit={(e) => void handleDamaged(e)}>
            <label className="field-label">
              Quantity damaged or lost
              <input
                className="field-input"
                type="number"
                min={1}
                step={1}
                inputMode="numeric"
                value={dmgQty}
                autoFocus
                onChange={(e) => setDmgQty(e.target.value)}
              />
            </label>
            <label className="field-label">
              Reason (required)
              <input
                className="field-input"
                type="text"
                value={dmgReason}
                placeholder="e.g. Broken bottle, expired"
                onChange={(e) => setDmgReason(e.target.value)}
              />
            </label>
            <ErrorBanner message={modalError} />
            <div className="row-actions">
              <button type="button" className="big-btn" onClick={() => setModal(null)} disabled={busy}>
                Cancel
              </button>
              <button type="submit" className="big-btn danger" disabled={busy}>
                {busy ? "Saving..." : "Record loss"}
              </button>
            </div>
          </form>
        </ModalSheet>
      ) : null}

      {modal === "edit" ? (
        <ProductFormModal
          mode="edit"
          initial={p}
          busy={busy}
          error={modalError}
          onCancel={() => setModal(null)}
          onSubmit={(data) => void handleEdit(data)}
        />
      ) : null}
    </div>
  );
}
