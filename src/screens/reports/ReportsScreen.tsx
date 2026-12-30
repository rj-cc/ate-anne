import { useI18n } from "../../i18n";
import { useCallback, useEffect, useState } from "react";
import { ErrorBanner, KV, SectionLabel, formatCentavos, formatDeduction, useSubmitLock } from "../../components/Ui";
import { extractErrorMessage, type BusinessDetail } from "../../ipc/business";
import {
  exportBusinessCsv,
  getReportSummary,
  type CsvExportResult,
  type ReportSummary,
} from "../../ipc/reports";

interface ReportsScreenProps {
  detail: BusinessDetail;
}

type Preset = "today" | "month" | "30d" | "all";

function localIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function rangeForPreset(preset: Preset): [string, string] {
  const now = new Date();
  const today = localIsoDate(now);
  if (preset === "today") return [today, today];
  if (preset === "month") return [`${today.slice(0, 7)}-01`, today];
  if (preset === "30d") {
    const d = new Date(now);
    d.setDate(d.getDate() - 29);
    return [localIsoDate(d), today];
  }
  return ["2000-01-01", "2099-12-31"];
}

const DATASETS: [string, string][] = [
  ["report_summary", "Profit summary"],
  ["sales", "Sales"],
  ["sale_items", "Sale items"],
  ["products", "Products & stock"],
  ["stock_movements", "Stock movements"],
  ["money_entries", "Money entries"],
  ["expenses", "Expenses"],
  ["owner_entries", "Owner money"],
  ["stock_ins", "Stock buys"],
  ["credit_payments", "Collected pending payments"],
];

export function ReportsScreen({ detail }: ReportsScreenProps) {
  const [preset, setPreset] = useState<Preset>("month");
  const [[fromDate, toDate], setRange] = useState<[string, string]>(() =>
    rangeForPreset("month"),
  );
  const { t } = useI18n();
  const [summary, setSummary] = useState<ReportSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [breakdownMode, setBreakdownMode] = useState<"daily" | "monthly">("daily");

  const [dataset, setDataset] = useState("sales");
  const { busy: exporting, runLocked: runExport } = useSubmitLock();
  const [exportResult, setExportResult] = useState<CsvExportResult | null>(null);
  const [copied, setCopied] = useState(false);

  const currency = detail.settings.currency;

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await getReportSummary({
        businessId: detail.business.id,
        fromDate,
        toDate,
      });
      setSummary(data);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [detail.business.id, fromDate, toDate]);

  useEffect(() => {
    void load();
  }, [load]);

  const selectPreset = (p: Preset) => {
    setPreset(p);
    setRange(rangeForPreset(p));
    setExportResult(null);
  };

  const handleExport = async () => {
    await runExport(async () => {
      setError("");
      setExportResult(null);
      setCopied(false);
      try {
        const res = await exportBusinessCsv({
          businessId: detail.business.id,
          dataset,
          fromDate,
          toDate,
        });
        setExportResult(res);
      } catch (err) {
        setError(extractErrorMessage(err));
      }
    });
  };

  const handleCopyCsv = async () => {
    if (!exportResult) return;
    try {
      await navigator.clipboard.writeText(exportResult.csvText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard may not be available in headless preview
    }
  };

  const breakdownRows =
    breakdownMode === "daily" ? summary?.dailySales ?? [] : summary?.monthlySales ?? [];

  return (
    <div className="screen-pad stack-12">
      <ErrorBanner message={error} />

      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {(
          [
            ["today", "Today"],
            ["month", "This month"],
            ["30d", "Last 30 days"],
            ["all", "All time"],
          ] as [Preset, string][]
        ).map(([p, label]) => (
          <button
            key={p}
            type="button"
            className={preset === p ? "chip active" : "chip"}
            onClick={() => selectPreset(p)}
          >
            {t(label)}
          </button>
        ))}
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
        <div>
          <label className="field-label">{t("From")}</label>
          <input
            type="date"
            className="field-input"
            value={fromDate}
            onChange={(e) => setRange([e.target.value, toDate])}
          />
        </div>
        <div>
          <label className="field-label">{t("To")}</label>
          <input
            type="date"
            className="field-input"
            value={toDate}
            onChange={(e) => setRange([fromDate, e.target.value])}
          />
        </div>
      </div>

      {loading ? (
        <div className="card" style={{ padding: 16 }}>
          <div className="muted">{t("Loading report...")}</div>
        </div>
      ) : summary ? (
        <>
          <div>
            <SectionLabel>{t("Profit summary")}</SectionLabel>
            <div className="card">
              <KV
                k={t("Sales ({0})", { "0": summary.salesCount })}
                v={formatCentavos(summary.salesTotalCentavos, currency)}
              />
              <KV
                k={t("Cost of goods sold")}
                v={formatDeduction(summary.cogsCentavos, currency)}
              />
              <KV
                k={t("Gross profit")}
                v={formatCentavos(summary.grossProfitCentavos, currency)}
                strong
              />
              <KV
                k={t("Business expenses")}
                v={formatDeduction(summary.expensesCentavos, currency)}
              />
              <KV
                k={t("Damaged / lost")}
                v={formatDeduction(summary.damagedLostCentavos, currency)}
              />
              <KV
                k={t("Net profit (Tubo)")}
                v={formatCentavos(summary.netProfitCentavos, currency)}
                strong
              />
            </div>
          </div>

          <div>
            <SectionLabel>{t("Sales by payment method (net of sukli)")}</SectionLabel>
            <div className="card">
              {summary.salesByPaymentMethod.length === 0 ? (
                <div style={{ padding: 14 }} className="muted">
                  
                  {t("No sales in this period.")}
                </div>
              ) : (
                summary.salesByPaymentMethod.map((pm) => (
                  <div key={pm.accountId} className="kv-row">
                    <div>
                      <div style={{ fontWeight: 600 }}>{pm.accountName}</div>
                      {pm.changeOutCentavos > 0 ? (
                        <div className="muted" style={{ fontSize: 11 }}>
                          
                          {t("In")} {formatCentavos(pm.paymentInCentavos, currency)}  {t("· Sukli −")}
                          {formatCentavos(pm.changeOutCentavos, currency)}
                        </div>
                      ) : null}
                    </div>
                    <span style={{ fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
                      {formatCentavos(pm.netCentavos, currency)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>

          <div>
            <SectionLabel>{t("Best sellers")}</SectionLabel>
            <div className="card">
              {summary.bestSellers.length === 0 ? (
                <div style={{ padding: 14 }} className="muted">
                  
                  {t("No items sold in this period.")}
                </div>
              ) : (
                summary.bestSellers.map((bs) => (
                  <div key={bs.productId} className="kv-row">
                    <div>
                      <div style={{ fontWeight: 600 }}>{bs.productName}</div>
                      <div className="muted" style={{ fontSize: 12 }}>
                        {bs.qtySold}  {t("sold · Profit")} {formatCentavos(bs.profitCentavos, currency)}
                      </div>
                    </div>
                    <span style={{ fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
                      {formatCentavos(bs.revenueCentavos, currency)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>

          <div>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: 6,
              }}
            >
              <SectionLabel>{t("Sales breakdown")}</SectionLabel>
              <div style={{ display: "flex", gap: 6 }}>
                <button
                  type="button"
                  className={breakdownMode === "daily" ? "chip active" : "chip"}
                  onClick={() => setBreakdownMode("daily")}
                >
                  
                  {t("Daily")}
                </button>
                <button
                  type="button"
                  className={breakdownMode === "monthly" ? "chip active" : "chip"}
                  onClick={() => setBreakdownMode("monthly")}
                >
                  
                  {t("Monthly")}
                </button>
              </div>
            </div>
            <div className="card">
              {breakdownRows.length === 0 ? (
                <div style={{ padding: 14 }} className="muted">
                  
                  {t("No sales in this period.")}
                </div>
              ) : (
                breakdownRows.map((r) => (
                  <div key={r.label} className="kv-row">
                    <div>
                      <div style={{ fontWeight: 600 }}>{r.label}</div>
                      <div className="muted" style={{ fontSize: 12 }}>
                        {t(r.count === 1 ? "{0} sale" : "{0} sales", { "0": r.count })} {t("· Gross profit")}{" "}
                        {formatCentavos(r.grossProfitCentavos, currency)}
                      </div>
                    </div>
                    <span style={{ fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
                      {formatCentavos(r.salesCentavos, currency)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>

          <div>
            <SectionLabel>{t("Other cash flows (separate from profit)")}</SectionLabel>
            <div className="card">
              <KV k={t("Stock buys")} v={formatCentavos(summary.stockBuysCentavos, currency)} />
              <KV k={t("Money received from sales")} v={formatCentavos(summary.receivedCentavos, currency)} />
              <KV k={t("Credit (utang) sales")} v={formatCentavos(summary.creditSalesCentavos, currency)} />
              <KV k={t("Still owed on these credit sales")} v={formatCentavos(summary.creditUnpaidCentavos, currency)} strong />
              <KV
                k={t("Owner withdrawals")}
                v={formatCentavos(summary.ownerWithdrawalsCentavos, currency)}
              />
              <KV
                k={t("Owner contributions")}
                v={formatCentavos(summary.ownerContributionsCentavos, currency)}
              />
              <KV
                k={
                  summary.transferFeesCentavos > 0
                    ? t("Transfers (fees {0} in expenses)", { "0": formatCentavos(summary.transferFeesCentavos, currency) })
                    : t("Transfers between accounts")
                }
                v={formatCentavos(summary.transfersTotalCentavos, currency)}
              />
            </div>
          </div>

          <div>
            <SectionLabel>{t("Export CSV for Excel or Sheets")}</SectionLabel>
            <div className="card" style={{ padding: 14, display: "grid", gap: 10 }}>
              <select
                className="field-input"
                value={dataset}
                onChange={(e) => {
                  setDataset(e.target.value);
                  setExportResult(null);
                }}
              >
                {DATASETS.map(([val, label]) => (
                  <option key={val} value={val}>
                    {t(label)}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="big-btn primary"
                disabled={exporting}
                onClick={handleExport}
              >
                {exporting ? t("Exporting...") : t("Export CSV")}
              </button>
              {exportResult ? (
                <div className="note-box" style={{ display: "grid", gap: 6 }}>
                  {exportResult.cancelled ? (
                    <div style={{ fontWeight: 600 }}>{t("Export cancelled.")}</div>
                  ) : (
                    <>
                      <div style={{ fontWeight: 700 }}>
                        {exportResult.savedExternally && exportResult.verified
                          ? t("Saved & verified {0} ({1} rows)", { "0": exportResult.fileName, "1": exportResult.rowCount })
                          : t("Saved {0} ({1} rows)", { "0": exportResult.fileName, "1": exportResult.rowCount })}
                      </div>
                      <button
                        type="button"
                        className="big-btn"
                        onClick={handleCopyCsv}
                      >
                        {copied ? t("Copied CSV text") : t("Copy CSV text")}
                      </button>
                    </>
                  )}
                </div>
              ) : null}
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
