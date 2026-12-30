import { useCallback, useEffect, useState } from "react";
import { ErrorBanner, Note, SectionLabel, formatCentavos } from "../../components/Ui";
import { extractErrorMessage } from "../../ipc/business";
import { getSalesList, type SaleSummary } from "../../ipc/sales";

export function SalesListScreen({
  businessId,
  currency,
  draftItemCount = 0,
  onNewSale,
  onOpenPending,
  onOpenSale,
}: {
  businessId: number;
  currency: string;
  draftItemCount?: number;
  onNewSale: () => void;
  onOpenPending: () => void;
  onOpenSale: (saleId: number) => void;
}) {
  const [sales, setSales] = useState<SaleSummary[]>([]);
  const [months, setMonths] = useState<string[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [search, setSearch] = useState("");
  const [month, setMonth] = useState("");
  const [includeReplaced, setIncludeReplaced] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(
    async (offset = 0, append = false) => {
      setLoading(true);
      setError("");
      try {
        const res = await getSalesList(businessId, { search, month, limit: 40, offset, includeReplaced });
        setSales((prev) => (append ? [...prev, ...res.sales] : res.sales));
        setMonths(res.months);
        setHasMore(res.hasMore);
      } catch (err) {
        setError(extractErrorMessage(err));
      } finally {
        setLoading(false);
      }
    },
    [businessId, search, month]
  );

  useEffect(() => {
    void load(0, false);
  }, [load]);

  return (
    <div className="screen-pad">
      <button type="button" className="big-btn primary" onClick={onNewSale}>
        + Record a sale
      </button>
      <button type="button" className="big-btn" style={{ marginTop: 8 }} onClick={onOpenPending}>
        Pending payments (utang)
      </button>

      <ErrorBanner message={error} />
      {draftItemCount > 0 ? (
        <button
          type="button"
          className="warn-banner"
          style={{ width: "100%", textAlign: "left", cursor: "pointer" }}
          onClick={onNewSale}
        >
          <strong>Resume unfinished sale</strong> ({draftItemCount} item{draftItemCount === 1 ? "" : "s"} saved in draft) ›
        </button>
      ) : null}

      <div style={{ display: "flex", gap: 6, marginTop: 10 }}>
        <button
          type="button"
          className={includeReplaced ? "chip active" : "chip"}
          onClick={() => setIncludeReplaced((v) => !v)}
        >
          {includeReplaced ? "Showing replaced sales" : "Show replaced sales"}
        </button>
      </div>
      <div style={{ marginTop: 10 }}>
        <input
          className="field-input"
          type="search"
          value={search}
          placeholder="Search receipt #, product, or note..."
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      {months.length > 0 ? (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
          <button
            type="button"
            className={month === "" ? "chip active" : "chip"}
            onClick={() => setMonth("")}
          >
            All months
          </button>
          {months.map((m) => (
            <button
              key={m}
              type="button"
              className={month === m ? "chip active" : "chip"}
              onClick={() => setMonth(m)}
            >
              {m}
            </button>
          ))}
        </div>
      ) : null}

      <SectionLabel>Sales ({sales.length})</SectionLabel>

      {sales.length === 0 && !loading ? (
        <Note>
          {search || month
            ? "No sales match this filter."
            : "No sales recorded yet. Tap '+ Record a sale' to log your first sale."}
        </Note>
      ) : (
        <div className="card">
          {sales.map((s) => (
            <button
              key={s.id}
              type="button"
              className="row-btn"
              onClick={() => onOpenSale(s.id)}
              style={s.status === "voided" ? { opacity: 0.6 } : undefined}
            >
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 600 }}>
                  #{s.receiptNo}{s.correctedFromReceiptNo ? ` · corrected from #${s.correctedFromReceiptNo}` : ""}{s.replacedByReceiptNo ? ` · replaced by #${s.replacedByReceiptNo}` : ""} · {s.itemsPreview || String(s.itemCount) + " item(s)"}
                </div>
                <div className="muted">
                  {s.localDate}
                  {s.status === "voided"
                    ? " · VOIDED"
                    : " · Tubo " + formatCentavos(s.profitCentavos, currency)}
                  {s.status !== "voided" && s.isCredit && s.balanceCentavos > 0
                    ? " · Pending " + formatCentavos(s.balanceCentavos, currency) + (s.customerName ? " (" + s.customerName + ")" : "")
                    : s.isCredit
                    ? " · Utang"
                    : ""}
                </div>
              </div>
              <div style={{ fontWeight: 700, whiteSpace: "nowrap" }}>
                {formatCentavos(s.totalCentavos, currency)}
              </div>
            </button>
          ))}
        </div>
      )}

      {hasMore ? (
        <button
          type="button"
          className="big-btn"
          style={{ marginTop: 12 }}
          disabled={loading}
          onClick={() => void load(sales.length, true)}
        >
          {loading ? "Loading..." : "Load more sales"}
        </button>
      ) : null}
    </div>
  );
}
