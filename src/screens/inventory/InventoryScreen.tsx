import { useCallback, useEffect, useState } from "react";
import mascotEmpty from "../../assets/mascot-empty-inventory.png";
import { ErrorBanner, SectionLabel, formatCentavos } from "../../components/Ui";
import { InsufficientFundsSheet } from "../../components/InsufficientFundsSheet";
import { extractErrorMessage, type Account, type Business } from "../../ipc/business";
import { extractInsufficientFunds, type InsufficientFundsDetails } from "../../ipc/client";
import { BatchProductsModal } from "./BatchProductsModal";
import { ImportProductsModal } from "./ImportProductsModal";
import {
  createProduct,
  createProductsBatch,
  exportProductList,
  getInventoryOverview,
  type InventoryOverview,
  type Product,
} from "../../ipc/inventory";
import { ProductFormModal, type ProductFormData } from "./ProductFormModal";
import { QuickPriceModal } from "../../components/QuickPriceModal";
import { useI18n } from "../../i18n";
import { formatPriceWithUnit, formatQty } from "../../utils/units";

export function InventoryScreen({
  businessId,
  currency,
  accounts = [],
  businesses = [],
  onAccountsChanged,
  onOpenProduct,
  onOpenStockIn,
}: {
  businessId: number;
  currency: string;
  accounts?: Account[];
  businesses?: Business[];
  onAccountsChanged?: () => void;
  onOpenProduct: (productId: number) => void;
  onOpenStockIn: () => void;
}) {
  const [overview, setOverview] = useState<InventoryOverview | null>(null);
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState("name");
  const [includeArchived, setIncludeArchived] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [showAdd, setShowAdd] = useState(false);
  const [showBatch, setShowBatch] = useState(false);
  const { t } = useI18n();
  const [showImport, setShowImport] = useState(false);
  const [quickPriceProd, setQuickPriceProd] = useState<Product | null>(null);
  const [notice, setNotice] = useState("");
  const [modalError, setModalError] = useState("");
  const [insufficient, setInsufficient] = useState<{ message: string; details: InsufficientFundsDetails } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await getInventoryOverview(businessId, search, sortBy, includeArchived);
      setOverview(data);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [businessId, search, sortBy, includeArchived]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (data: ProductFormData, addAnother: boolean): Promise<boolean> => {
    setBusy(true);
    setModalError("");
    setNotice("");
    try {
      if (data.qty && data.qty > 0) {
        await createProductsBatch({
          businessId,
          items: [
            {
              name: data.name,
              defaultPriceCentavos: data.defaultPriceCentavos,
              sku: data.sku,
              categoryName: data.categoryName,
              unit: data.unit,
              sellMode: data.sellMode,
              lowStockThreshold: data.lowStockThreshold ?? undefined,
              notes: data.notes,
              qty: data.qty,
              totalCostCentavos: data.totalCostCentavos,
            },
          ],
          stockMode: data.stockMode ?? "opening",
          accountId: data.accountId,
        });
        onAccountsChanged?.();
      } else {
        await createProduct({ businessId, ...data });
      }
      if (!addAnother) setShowAdd(false);
      setNotice(t("Added \"{0}\".", { "0": data.name }));
      await load();
      return true;
    } catch (err) {
      const inf = extractInsufficientFunds(err);
      if (inf) {
        setInsufficient(inf);
      } else {
        setModalError(extractErrorMessage(err));
      }
      return false;
    } finally {
      setBusy(false);
    }
  };

  const handleExportList = async () => {
    setError("");
    setNotice("");
    try {
      const res = await exportProductList(businessId);
      setNotice(t("Exported {0} product(s) to {1}.", { "0": res.count, "1": res.fileName }));
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  };

  const stockBadge = (p: Product, defaultLow: number, defaultLowKilo: number) => {
    const mode = p.sellMode ?? "piece";
    const qtyLabel = formatQty(p.stockQty, mode, mode === "piece" ? p.unit || "pcs" : undefined);
    if (p.archivedAt) return { text: t("Archived"), tone: "muted" as const };
    if (!p.openingDone) return { text: t("Set starting stock"), tone: "muted" as const };
    if (p.stockQty === 0) return { text: t("Out of stock"), tone: "danger" as const };
    const thresh = p.lowStockThreshold ?? (mode === "kilo" ? defaultLowKilo : defaultLow);
    if (thresh > 0 && p.stockQty <= thresh) {
      return { text: t("Low") + ": " + qtyLabel, tone: "warn" as const };
    }
    return { text: qtyLabel, tone: "ok" as const };
  };

  return (
    <div className="screen-pad">
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
        <button
          type="button"
          className="big-btn primary"
          onClick={() => {
            setModalError("");
            setShowAdd(true);
          }}
        >
          {t("+ Add product")}
        </button>
        <button type="button" className="big-btn" onClick={onOpenStockIn}>
          {t("+ Stock in")}
        </button>
      </div>

      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 10 }}>
        <button type="button" className="chip" onClick={() => setShowBatch(true)}>
          
          {t("+ Add several")}
        </button>
        <button type="button" className="chip" onClick={() => setShowImport(true)}>
          {t("Import products")}
        </button>
        <button type="button" className="chip" onClick={() => void handleExportList()}>
          
          {t("Export list")}
        </button>
      </div>
      {notice ? <div className="note-box" style={{ marginTop: 10 }}>{notice}</div> : null}
      <ErrorBanner message={error} />

      {overview ? (
        <>
          <SectionLabel>{t("Summary")}</SectionLabel>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            <div className="card" style={{ padding: 12 }}>
              <div className="muted">{t("Inventory value (at cost)")}</div>
              <div style={{ fontSize: 20, fontWeight: 700, marginTop: 4 }}>
                {formatCentavos(overview.totalInventoryValueCentavos, currency)}
              </div>
            </div>
            <div className="card" style={{ padding: 12 }}>
              <div className="muted">{t("Stock status")}</div>
              <div style={{ fontSize: 15, fontWeight: 600, marginTop: 4 }}>
                {(() => {
                  const pcs = overview.products.filter((p) => (p.sellMode ?? "piece") === "piece").reduce((s, p) => s + p.stockQty, 0);
                  const grams = overview.products.filter((p) => p.sellMode === "kilo").reduce((s, p) => s + p.stockQty, 0);
                  if (pcs > 0 && grams > 0) return pcs + " " + t("pcs") + " · " + formatQty(grams, "kilo");
                  if (grams > 0) return formatQty(grams, "kilo");
                  return pcs + " " + t("pcs");
                })()}
              </div>
              <div className="muted" style={{ marginTop: 2 }}>
                {overview.outOfStockCount}  {t("out ·")} {overview.lowStockCount}  {t("low")}
              </div>
            </div>
          </div>

          <div style={{ marginTop: 14 }}>
            <input
              className="field-input"
              type="search"
              value={search}
              placeholder={t("Search products, SKU, or category...")}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
            {[
              ["name", "A–Z"],
              ["stock_asc", "Lowest stock"],
              ["price_desc", "Price"],
            ].map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={sortBy === id ? "chip active" : "chip"}
                onClick={() => setSortBy(id)}
              >
                {t(label)}
              </button>
            ))}
            <button
              type="button"
              className={includeArchived ? "chip active" : "chip"}
              onClick={() => setIncludeArchived((v) => !v)}
            >
              {includeArchived ? t("Showing archived") : t("Show archived")}
            </button>
          </div>

          <SectionLabel>{t("Products (")}{overview.products.length})</SectionLabel>

          {overview.products.length === 0 ? (
            <div className="card">
              <div className="coming-soon-box">
                <img
                  src={mascotEmpty}
                  alt={t("Ate Anne peeking into an empty box")}
                  style={{ width: 124, height: "auto", marginBottom: 4 }}
                />
                <div style={{ fontSize: 18, fontWeight: 600 }}>
                  {search ? t("No matching products") : t("No products yet")}
                </div>
                <div className="muted" style={{ maxWidth: 280 }}>
                  {search
                    ? t("Try a different search term.")
                    : t("Add your first product, then enter its starting stock count and cost.")}
                </div>
              </div>
            </div>
          ) : (
            <div className="card">
              {overview.products.map((p) => {
                const mode = p.sellMode ?? "piece";
                const badge = stockBadge(p, overview.defaultLowStock, overview.defaultLowStockKilo ?? 0);
                return (
                  <div key={p.id} className="row-btn static" style={{ gap: 8 }}>
                    <button
                      type="button"
                      style={{
                        flex: 1,
                        minWidth: 0,
                        background: "none",
                        border: "none",
                        padding: 0,
                        textAlign: "left",
                        color: "inherit",
                        cursor: "pointer",
                      }}
                      onClick={() => onOpenProduct(p.id)}
                    >
                      <div style={{ fontWeight: 600 }}>
                        {p.name}
                        {mode === "kilo" ? <span className="muted" style={{ fontWeight: 400, fontSize: 12 }}>  {t("(kg)")}</span> : null}
                      </div>
                      <div className="muted">
                        {formatPriceWithUnit(p.defaultPriceCentavos, currency, mode)}
                        {p.avgCostCentavos > 0
                          ? " · " + t("Avg") + " " + formatPriceWithUnit(p.avgCostCentavos, currency, mode)
                          : ""}
                        {p.categoryName ? " · " + p.categoryName : ""}
                      </div>
                    </button>
                    <button
                      type="button"
                      className="chip"
                      style={{ padding: "4px 8px", fontSize: 12, minHeight: 30 }}
                      onClick={() => setQuickPriceProd(p)}
                    >
                      {t("Price")}
                    </button>
                    <span
                      className={
                        badge.tone === "danger"
                          ? "status-badge danger"
                          : badge.tone === "warn"
                          ? "status-badge warn"
                          : "status-badge"
                      }
                    >
                      {badge.text}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </>
      ) : loading ? (
        <div className="muted" style={{ padding: 20, textAlign: "center" }}>
          
          {t("Loading inventory...")}
        </div>
      ) : null}

      {showAdd ? (
        <ProductFormModal
          mode="create"
          busy={busy}
          error={modalError}
          onCancel={() => setShowAdd(false)}
          accounts={accounts}
          currency={currency}
          onSubmit={(data, addAnother) => handleCreate(data, addAnother)}
        />
      ) : null}
      {showBatch ? (
        <BatchProductsModal
          businessId={businessId}
          currency={currency}
          accounts={accounts}
          onClose={() => setShowBatch(false)}
          onAccountsChanged={onAccountsChanged}
          onSaved={(count) => {
            setShowBatch(false);
            setNotice(t("Added {0} product(s).", { "0": count }));
            void load();
          }}
        />
      ) : null}
      {quickPriceProd ? (
        <QuickPriceModal
          businessId={businessId}
          product={quickPriceProd}
          currency={currency}
          onClose={() => setQuickPriceProd(null)}
          onSaved={(updated) => {
            setQuickPriceProd(null);
            setNotice(t('Updated price for "{0}".', { "0": updated.name }));
            void load();
          }}
        />
      ) : null}
      {showImport ? (
        <ImportProductsModal
          businessId={businessId}
          currency={currency}
          businesses={businesses}
          onClose={() => setShowImport(false)}
          onImported={(impCount, skipCount) => {
            setShowImport(false);
            setNotice(t("Imported {0} product(s){1}.", { "0": impCount, "1": skipCount > 0 ? " " + t("({0} duplicate skipped)", { "0": skipCount }) : "" }))
            void load();
          }}
        />
      ) : null}
      {insufficient ? (
        <InsufficientFundsSheet
          businessId={businessId}
          currency={currency}
          details={insufficient.details}
          message={insufficient.message}
          onClose={() => setInsufficient(null)}
          onFunded={() => {
            setInsufficient(null);
            onAccountsChanged?.();
          }}
        />
      ) : null}
    </div>
  );
}
