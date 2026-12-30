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
import { QuickPriceModal } from "../../components/QuickPriceModal";
import { useI18n } from "../../i18n";
import { formatQty, formatQtyForInput, parseKgToGrams, parsePieceQty } from "../../utils/units";

type ActiveModal = "opening" | "adjust" | "damaged" | "price" | "edit" | "delete" | null;

function movementLabel(kind: string): string {
  switch (kind) {
    case "opening": return "Starting stock";
    case "stock_in": return "Stock in";
    case "sale": return "Sale";
    case "adjustment_in": return "Adjustment (+)";
    case "adjustment_out": return "Adjustment (−)";
    case "damaged_lost": return "Damaged / lost";
    case "reversal": return "Void reversal";
    default: return kind;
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
  const { t } = useI18n();
  const [dmgMode, setDmgMode] = useState<"lost" | "actual">("lost");
  const [dmgQty, setDmgQty] = useState("1");
  const [dmgActual, setDmgActual] = useState("");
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
    const isKilo = detail?.product.sellMode === "kilo";
    const qty = isKilo ? parseKgToGrams(openQty) : parsePieceQty(openQty);
    const totalCost = parseMoneyToCentavos(openCost);
    if (qty === null || qty < 0) {
      setModalError(isKilo ? t("Enter a valid weight in kg (0 or higher).") : t("Enter a whole number 0 or higher."));
      return;
    }
    if (totalCost === null || totalCost < 0) {
      setModalError(t("Enter a valid total cost (e.g. 600)."));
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
    const isKilo = detail?.product.sellMode === "kilo";
    const counted = isKilo ? parseKgToGrams(adjCounted) : parsePieceQty(adjCounted);
    if (counted === null || counted < 0) {
      setModalError(isKilo ? t("Enter the actual weighed kg (0 or higher).") : t("Enter the actual counted quantity (0 or higher)."));
      return;
    }
    let unitCost: number | null = null;
    if (adjUnitCost.trim() !== "") {
      const parsed = parseMoneyToCentavos(adjUnitCost);
      if (parsed === null || parsed < 0) {
        setModalError(t("Enter a valid unit cost."));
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
    const isKilo = detail?.product.sellMode === "kilo";
    let qty = 0;
    let actualQty: number | undefined = undefined;
    if (dmgMode === "actual") {
      const parsedActual = isKilo ? parseKgToGrams(dmgActual) : parsePieceQty(dmgActual);
      if (parsedActual === null || parsedActual < 0) {
        setModalError(isKilo ? t("Enter a valid actual weight in kg (0 or higher).") : t("Enter a valid actual count (0 or higher)."));
        return;
      }
      if (detail && parsedActual >= detail.product.stockQty) {
        setModalError(t("Actual amount must be less than current stock to record a loss."));
        return;
      }
      actualQty = parsedActual;
      qty = detail ? detail.product.stockQty - parsedActual : 0;
    } else {
      const parsedLost = isKilo ? parseKgToGrams(dmgQty) : parsePieceQty(dmgQty);
      if (parsedLost === null || parsedLost <= 0) {
        setModalError(isKilo ? t("Enter a lost weight greater than 0 kg.") : t("Enter how many pieces were damaged or lost."));
        return;
      }
      qty = parsedLost;
    }
    await runLocked(async () => {
    try {
      const next = await recordDamagedLost({
        businessId,
        productId,
        qty,
        actualQty,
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
    return <div className="screen-pad muted">{t("Loading product...")}</div>;
  }
  if (!detail) {
    return (
      <div className="screen-pad">
        <ErrorBanner message={error || t("Product not found.")} />
      </div>
    );
  }

  const p = detail.product;

  return (
    <div className="screen-pad">
      <ErrorBanner message={error} />

      <div style={{ fontSize: 22, fontWeight: 700, marginBottom: 4 }}>{p.name}</div>
      {p.archivedAt ? <Note>{t("This product is archived.")}</Note> : null}

      {!p.openingDone && !p.archivedAt ? (
        <div style={{ marginTop: 10 }}>
          <Note>
            
            {t("Starting stock has not been set yet. Enter your current stock count and total cost once so low-stock warnings and profit (tubo) stay accurate.")}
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
            
            {t("Set starting stock")}
          </button>
        </div>
      ) : null}

      <SectionLabel>{t("Stock & pricing")}</SectionLabel>
      <div className="card">
        <KV k={t("Selling price")} v={formatCentavos(p.defaultPriceCentavos, currency) + (p.sellMode === "kilo" ? "/kg" : "")} strong />
        <KV k={t("Stock on hand")} v={formatQty(p.stockQty, p.sellMode ?? "piece", p.unit)} strong />
        <KV k={p.sellMode === "kilo" ? t("Average cost / kg") : t("Average unit cost")} v={formatCentavos(p.avgCostCentavos, currency) + (p.sellMode === "kilo" ? "/kg" : "")} />
        <KV k={t("Stock value (at cost)")} v={formatCentavos(p.stockValueCentavos, currency)} />
        {p.categoryName ? <KV k={t("Category")} v={p.categoryName} /> : null}
        {p.sku ? <KV k={t("SKU")} v={p.sku} /> : null}
        {p.lowStockThreshold !== null ? (
          <KV k={t("Low-stock warning")} v={formatQty(p.lowStockThreshold, p.sellMode ?? "piece", p.unit)} />
        ) : null}
        {p.notes ? <KV k={t("Notes")} v={p.notes} /> : null}
      </div>

      {!p.archivedAt ? (
        <div className="stack" style={{ marginTop: 14 }}>
          <button
            type="button"
            className="big-btn"
            onClick={() => {
              setModalError("");
              setModal("price");
            }}
          >
            {t("Change selling price")}
          </button>
          <button
            type="button"
            className="big-btn"
            onClick={() => {
              setModalError("");
              setAdjCounted(formatQtyForInput(p.stockQty, p.sellMode ?? "piece"));
              setAdjUnitCost("");
              setAdjReason("");
              setModal("adjust");
            }}
          >
            
            {t("Adjust stock (physical count)")}
          </button>
          <button
            type="button"
            className="big-btn"
            onClick={() => {
              setModalError("");
              setDmgQty(p.sellMode === "kilo" ? "0.25" : "1"); setDmgActual(formatQtyForInput(p.stockQty, p.sellMode ?? "piece"));
              setDmgReason("");
              setModal("damaged");
            }}
          >
            {t("Spoilage / shrinkage / lost")}
          </button>
          <button
            type="button"
            className="big-btn"
            onClick={() => {
              setModalError("");
              setModal("edit");
            }}
          >
            
            {t("Edit product")}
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
          {p.archivedAt ? t("Restore product") : t("Archive product")}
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
          
          {t("Delete product")}
        </button>
      </div>

      {modal === "delete" ? (
        <ModalSheet
          title={t("Delete {0}?", { "0": p.name })}
          subtitle={t("The product will disappear from lists and pickers. Past sales and reports keep its name.")}
          onClose={() => setModal(null)}
        >
          {p.stockQty > 0 ? (
            <Note>
              
              {t("This product still has")} {formatQty(p.stockQty, p.sellMode ?? "piece", p.unit)}  {t("in stock (value")} {formatCentavos(p.stockValueCentavos, currency)}{t("). Deleting it removes that stock from your inventory.")}
            </Note>
          ) : null}
          <ErrorBanner message={deleteError} />
          <div className="row-actions">
            <button type="button" className="big-btn" onClick={() => setModal(null)} disabled={busy}>
              
              {t("Cancel")}
            </button>
            <button type="button" className="big-btn danger" onClick={() => void handleDelete()} disabled={busy}>
              {busy ? t("Deleting...") : t("Delete product")}
            </button>
          </div>
        </ModalSheet>
      ) : null}

      <SectionLabel>{t("Stock movement history (")}{detail.movements.length})</SectionLabel>
      {detail.movements.length === 0 ? (
        <Note>{t("No stock movements recorded yet.")}</Note>
      ) : (
        <div className="card">
          {detail.movements.map((m) => (
            <div key={m.id} className="row-btn static">
              <div>
                <div style={{ fontWeight: 600 }}>{t(movementLabel(m.movementType))}</div>
                <div className="muted">
                  {m.localDate}
                  {m.note ? " · " + m.note : ""}
                </div>
              </div>
              <div style={{ textAlign: "right" }}>
                <div style={{ fontWeight: 600 }}>
                  {m.qtyDelta > 0 ? "+" : m.qtyDelta < 0 ? "−" : ""}{formatQty(Math.abs(m.qtyDelta), p.sellMode ?? "piece", p.unit)}
                </div>
                <div className="muted">
                  {formatCentavos(m.valueDeltaCentavos, currency)} · {formatQty(m.qtyAfter, p.sellMode ?? "piece", p.unit)}  {t("left")}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {modal === "opening" ? (
        <ModalSheet
          title={t("Set starting stock")}
          subtitle={t("One-time starting count and total cost for this product.")}
          onClose={() => setModal(null)}
        >
          <form onSubmit={(e) => void handleOpening(e)}>
            <label className="field-label">
              
              {t("Quantity on hand (whole pieces)")}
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
              
              {t("Total cost of this starting stock")}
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
                
                {t("Cancel")}
              </button>
              <button type="submit" className="big-btn primary" disabled={busy}>
                {busy ? t("Saving...") : t("Save starting stock")}
              </button>
            </div>
          </form>
        </ModalSheet>
      ) : null}

      {modal === "adjust" ? (
        <ModalSheet
          title={t("Adjust stock")}
          subtitle={t("Current stock is {0}. Enter the actual counted quantity.", { "0": formatQty(p.stockQty, p.sellMode ?? "piece", p.unit) })}
          onClose={() => setModal(null)}
        >
          <form onSubmit={(e) => void handleAdjust(e)}>
            <label className="field-label">
              
              {t("Actual counted quantity")}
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
              
              {t("Unit cost for added pieces (optional)")}
              <input
                className="field-input"
                type="number"
                min={0}
                step="0.01"
                inputMode="decimal"
                value={adjUnitCost}
                placeholder={t("Uses current average cost if blank")}
                onChange={(e) => setAdjUnitCost(e.target.value)}
              />
            </label>
            <label className="field-label">
              
              {t("Reason (required)")}
              <input
                className="field-input"
                type="text"
                value={adjReason}
                placeholder={t("e.g. Physical count")}
                onChange={(e) => setAdjReason(e.target.value)}
              />
            </label>
            <ErrorBanner message={modalError} />
            <div className="row-actions">
              <button type="button" className="big-btn" onClick={() => setModal(null)} disabled={busy}>
                
                {t("Cancel")}
              </button>
              <button type="submit" className="big-btn primary" disabled={busy}>
                {busy ? t("Saving...") : t("Save adjustment")}
              </button>
            </div>
          </form>
        </ModalSheet>
      ) : null}

      {modal === "damaged" ? (
        <ModalSheet
          title={t("Spoilage / shrinkage / lost")}
          subtitle={t("Current stock: {0} · Removes stock at average cost and counts as a loss.", { "0": formatQty(p.stockQty, p.sellMode ?? "piece") })}
          onClose={() => setModal(null)}
        >
          <form onSubmit={(e) => void handleDamaged(e)}>
            <div style={{ display: "flex", gap: 6, marginBottom: 10 }}>
              <button
                type="button"
                className={`chip ${dmgMode === "lost" ? "active" : ""}`}
                style={{ flex: 1 }}
                onClick={() => setDmgMode("lost")}
              >
                {p.sellMode === "kilo" ? t("By lost weight") : t("By lost quantity")}
              </button>
              <button
                type="button"
                className={`chip ${dmgMode === "actual" ? "active" : ""}`}
                style={{ flex: 1 }}
                onClick={() => setDmgMode("actual")}
              >
                {p.sellMode === "kilo" ? t("By actual weighed amount") : t("By actual count")}
              </button>
            </div>
            {dmgMode === "lost" ? (
              <label className="field-label">
                {p.sellMode === "kilo" ? t("Lost weight (kg)") : t("Lost quantity")}
                <input
                  className="field-input"
                  type="text"
                  inputMode={p.sellMode === "kilo" ? "decimal" : "numeric"}
                  value={dmgQty}
                  autoFocus
                  onChange={(e) => setDmgQty(e.target.value)}
                />
              </label>
            ) : (
              <label className="field-label">
                {p.sellMode === "kilo" ? t("Actual weight on hand (kg)") : t("Actual count on hand")}
                <input
                  className="field-input"
                  type="text"
                  inputMode={p.sellMode === "kilo" ? "decimal" : "numeric"}
                  value={dmgActual}
                  autoFocus
                  onChange={(e) => setDmgActual(e.target.value)}
                />
              </label>
            )}
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 8 }}>
              {[
                "Spoiled",
                "Trimmed / bones",
                "Dried out / weight loss",
                "Counts differ",
                "Damaged / broken",
                "Lost / missing",
              ].map((r) => (
                <button
                  key={r}
                  type="button"
                  className={`chip ${dmgReason === r ? "active" : ""}`}
                  style={{ fontSize: 12, padding: "4px 10px" }}
                  onClick={() => setDmgReason(r)}
                >
                  {t(r)}
                </button>
              ))}
            </div>
            <label className="field-label">
              {t("Reason")}
              <input
                className="field-input"
                type="text"
                value={dmgReason}
                placeholder={t("e.g. Spoiled, Trimmed / bones, Weight loss")}
                onChange={(e) => setDmgReason(e.target.value)}
              />
            </label>
            <ErrorBanner message={modalError} />
            <div className="row-actions">
              <button type="button" className="big-btn" onClick={() => setModal(null)} disabled={busy}>{t("Cancel")}</button>
              <button type="submit" className="big-btn danger" disabled={busy}>{busy ? t("Saving...") : t("Record loss")}</button>
            </div>
          </form>
        </ModalSheet>
      ) : null}

      {modal === "price" ? (
        <QuickPriceModal
          businessId={businessId}
          product={p}
          currency={currency}
          onClose={() => setModal(null)}
          onSaved={() => {
            setModal(null);
            void load();
          }}
        />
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
