import { useState } from "react";
import { ErrorBanner, ModalSheet, Note, formatCentavos, useSubmitLock } from "../../components/Ui";
import { extractErrorMessage, type Business } from "../../ipc/business";
import {
  importProducts,
  previewImportFromBusiness,
  previewImportFromFile,
  type ImportCandidate,
  type ProductImportPreview,
} from "../../ipc/inventory";
import { useI18n } from "../../i18n";

export function ImportProductsModal({
  businessId,
  currency,
  businesses,
  onClose,
  onImported,
}: {
  businessId: number;
  currency: string;
  businesses: Business[];
  onClose: () => void;
  onImported: (importedCount: number, skippedCount: number) => void;
}) {
  const { t } = useI18n();
  const otherBusinesses = businesses.filter((b) => b.id !== businessId && !b.archivedAt);
  const [preview, setPreview] = useState<ProductImportPreview | null>(null);
  const [selectedBizIdx, setSelectedBizIdx] = useState(0);
  const [checkedKeys, setCheckedKeys] = useState<Record<string, boolean>>({});
  const [includeStock, setIncludeStock] = useState(false);
  const [error, setError] = useState("");
  const { busy, runLocked } = useSubmitLock();

  const applyPreview = (p: ProductImportPreview) => {
    setPreview(p);
    setSelectedBizIdx(0);
    const initial: Record<string, boolean> = {};
    const list = p.businesses[0]?.products ?? [];
    list.forEach((it, idx) => {
      initial[String(idx)] = !it.isDuplicate;
    });
    setCheckedKeys(initial);
  };

  const loadFromBusiness = async (sourceId: number) => {
    setError("");
    await runLocked(async () => {
      try {
        const p = await previewImportFromBusiness(businessId, sourceId);
        applyPreview(p);
      } catch (e) {
        setError(extractErrorMessage(e));
      }
    });
  };

  const loadFromFile = async (kind: "backup" | "list") => {
    setError("");
    await runLocked(async () => {
      try {
        const p = await previewImportFromFile(businessId, kind);
        applyPreview(p);
      } catch (e) {
        setError(extractErrorMessage(e));
      }
    });
  };

  const activeList: ImportCandidate[] = preview?.businesses[selectedBizIdx]?.products ?? [];
  const selectedItems = activeList.filter((_, idx) => checkedKeys[String(idx)]);

  const confirmImport = async () => {
    setError("");
    if (selectedItems.length === 0) {
      setError(t("Select at least one product to import."));
      return;
    }
    await runLocked(async () => {
      try {
        const res = await importProducts({
          businessId,
          items: selectedItems.map(({ isDuplicate: _dup, ...rest }) => rest),
          includeStock,
          skipDuplicates: true,
        });
        onImported(res.importedCount, res.skippedCount);
      } catch (e) {
        setError(extractErrorMessage(e));
      }
    });
  };

  return (
    <ModalSheet
      title={t("Import products")}
      subtitle={t("Copy products from another business, a backup file, or an exported product list.")}
      onClose={onClose}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 10 }}>
        <ErrorBanner message={error} />

        {!preview ? (
          <>
            {otherBusinesses.length > 0 ? (
              <div className="card" style={{ padding: 10, display: "flex", flexDirection: "column", gap: 6 }}>
                <div style={{ fontWeight: 700, fontSize: 13 }}>{t("From another business on this phone")}</div>
                {otherBusinesses.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    className="big-btn"
                    disabled={busy}
                    onClick={() => void loadFromBusiness(b.id)}
                  >
                    
                    {t("Copy from")} {b.name}
                  </button>
                ))}
              </div>
            ) : null}
            <button
              type="button"
              className="big-btn"
              disabled={busy}
              onClick={() => void loadFromFile("list")}
            >
              
              {t("Pick product list file (.ateanne-products.json)")}
            </button>
            <button
              type="button"
              className="big-btn"
              disabled={busy}
              onClick={() => void loadFromFile("backup")}
            >
              
              {t("Pick Ate Anne backup file (ate-anne-backup-*.sqlite)")}
            </button>
            <button type="button" className="big-btn" onClick={onClose}>
              
              {t("Cancel")}
            </button>
          </>
        ) : (
          <>
            <Note>{t("Source:")} {preview.sourceLabel}</Note>
            {preview.businesses.length > 1 ? (
              <select
                className="field-input"
                value={selectedBizIdx}
                onChange={(e) => {
                  const idx = Number(e.target.value);
                  setSelectedBizIdx(idx);
                  const next: Record<string, boolean> = {};
                  (preview.businesses[idx]?.products ?? []).forEach((it, i) => {
                    next[String(i)] = !it.isDuplicate;
                  });
                  setCheckedKeys(next);
                }}
              >
                {preview.businesses.map((b, i) => (
                  <option key={b.businessId} value={i}>
                    {b.businessName} ({b.products.length}  {t("products)")}
                  </option>
                ))}
              </select>
            ) : null}

            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
              <input
                type="checkbox"
                checked={includeStock}
                onChange={(e) => setIncludeStock(e.target.checked)}
              />
              <span>{t("Also copy stock quantities (as opening stock, no money deducted)")}</span>
            </label>

            <div style={{ maxHeight: 240, overflowY: "auto", display: "flex", flexDirection: "column", gap: 6 }}>
              {activeList.map((it, idx) => (
                <label
                  key={idx}
                  className="card"
                  style={{
                    padding: 10,
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    opacity: it.isDuplicate ? 0.6 : 1,
                  }}
                >
                  <input
                    type="checkbox"
                    checked={Boolean(checkedKeys[String(idx)])}
                    disabled={it.isDuplicate}
                    onChange={(e) =>
                      setCheckedKeys((prev) => ({ ...prev, [String(idx)]: e.target.checked }))
                    }
                  />
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 600, fontSize: 13 }}>{it.name}</div>
                    <div className="muted" style={{ fontSize: 12 }}>
                      {formatCentavos(it.defaultPriceCentavos, currency)}
                      {it.stockQty > 0 ? t(" · Stock: {0}", { "0": it.stockQty }) : ""}
                      {it.isDuplicate ? t(" · Already exists (skipped)") : ""}
                    </div>
                  </div>
                </label>
              ))}
            </div>

            <div className="row-actions">
              <button type="button" className="big-btn" disabled={busy} onClick={() => setPreview(null)}>
                
                {t("Back")}
              </button>
              <button type="button" className="big-btn primary" disabled={busy} onClick={() => void confirmImport()}>
                {busy ? t("Importing...") : t(selectedItems.length === 1 ? "Import {0} product" : "Import {0} products", { "0": selectedItems.length })}
              </button>
            </div>
          </>
        )}
      </div>
    </ModalSheet>
  );
}
