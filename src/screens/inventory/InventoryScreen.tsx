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
  const [showImport, setShowImport] = useState(false);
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
      setNotice(`Added "${data.name}".`);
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
      setNotice(`Exported ${res.count} product(s) to ${res.fileName}.`);
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  };

  const stockBadge = (p: Product, defaultLow: number) => {
    if (p.archivedAt) return { text: "Archived", tone: "muted" as const };
    if (!p.openingDone) return { text: "Set starting stock", tone: "muted" as const };
    if (p.stockQty === 0) return { text: "Out of stock", tone: "danger" as const };
    const thresh = p.lowStockThreshold ?? defaultLow;
    if (thresh > 0 && p.stockQty <= thresh) {
      return { text: "Low: " + String(p.stockQty) + " left", tone: "warn" as const };
    }
    return { text: String(p.stockQty) + " " + (p.unit || "pcs"), tone: "ok" as const };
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
          + Add product
        </button>
        <button type="button" className="big-btn" onClick={onOpenStockIn}>
          + Stock in
        </button>
      </div>

      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 10 }}>
        <button type="button" className="chip" onClick={() => setShowBatch(true)}>
          + Add several
        </button>
        <button type="button" className="chip" onClick={() => setShowImport(true)}>
          Import products
        </button>
        <button type="button" className="chip" onClick={() => void handleExportList()}>
          Export list
        </button>
      </div>
      {notice ? <div className="note-box" style={{ marginTop: 10 }}>{notice}</div> : null}
      <ErrorBanner message={error} />

      {overview ? (
        <>
          <SectionLabel>Summary</SectionLabel>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            <div className="card" style={{ padding: 12 }}>
              <div className="muted">Inventory value (at cost)</div>
              <div style={{ fontSize: 20, fontWeight: 700, marginTop: 4 }}>
                {formatCentavos(overview.totalInventoryValueCentavos, currency)}
              </div>
            </div>
            <div className="card" style={{ padding: 12 }}>
              <div className="muted">Stock status</div>
              <div style={{ fontSize: 15, fontWeight: 600, marginTop: 4 }}>
                {overview.totalUnits} units
              </div>
              <div className="muted" style={{ marginTop: 2 }}>
                {overview.outOfStockCount} out · {overview.lowStockCount} low
              </div>
            </div>
          </div>

          <div style={{ marginTop: 14 }}>
            <input
              className="field-input"
              type="search"
              value={search}
              placeholder="Search products, SKU, or category..."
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
                {label}
              </button>
            ))}
            <button
              type="button"
              className={includeArchived ? "chip active" : "chip"}
              onClick={() => setIncludeArchived((v) => !v)}
            >
              {includeArchived ? "Showing archived" : "Show archived"}
            </button>
          </div>

          <SectionLabel>Products ({overview.products.length})</SectionLabel>

          {overview.products.length === 0 ? (
            <div className="card">
              <div className="coming-soon-box">
                <img
                  src={mascotEmpty}
                  alt="Ate Anne peeking into an empty box"
                  style={{ width: 124, height: "auto", marginBottom: 4 }}
                />
                <div style={{ fontSize: 18, fontWeight: 600 }}>
                  {search ? "No matching products" : "No products yet"}
                </div>
                <div className="muted" style={{ maxWidth: 280 }}>
                  {search
                    ? "Try a different search term."
                    : "Add your first product, then enter its starting stock count and cost."}
                </div>
              </div>
            </div>
          ) : (
            <div className="card">
              {overview.products.map((p) => {
                const badge = stockBadge(p, overview.defaultLowStock);
                return (
                  <button
                    key={p.id}
                    type="button"
                    className="row-btn"
                    onClick={() => onOpenProduct(p.id)}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 600 }}>{p.name}</div>
                      <div className="muted">
                        Sell {formatCentavos(p.defaultPriceCentavos, currency)}
                        {p.avgCostCentavos > 0
                          ? " · Avg cost " + formatCentavos(p.avgCostCentavos, currency)
                          : ""}
                        {p.categoryName ? " · " + p.categoryName : ""}
                      </div>
                    </div>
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
                  </button>
                );
              })}
            </div>
          )}
        </>
      ) : loading ? (
        <div className="muted" style={{ padding: 20, textAlign: "center" }}>
          Loading inventory...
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
            setNotice(`Added ${count} product(s).`);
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
            setNotice(`Imported ${impCount} product(s)${skipCount > 0 ? ` (${skipCount} duplicate skipped)` : ""}.`);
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
