import { useI18n } from "../../i18n";
import { useCallback, useEffect, useState } from "react";
import { ErrorBanner, KV, SectionLabel, formatCentavos } from "../../components/Ui";
import { extractErrorMessage, type BusinessDetail } from "../../ipc/business";
import { getDashboardSummary, type DashboardSummary } from "../../ipc/reports";

interface DashboardScreenProps {
  detail: BusinessDetail;
  onNewSale: () => void;
  onOpenPending?: () => void;
  onOpenSale: (saleId: number) => void;
  onOpenCashBank: () => void;
  onOpenInventory: () => void;
  onOpenReports: () => void;
  onOpenBackup?: () => void;
}

export function DashboardScreen({
  detail,
  onNewSale,
  onOpenPending,
  onOpenSale,
  onOpenCashBank,
  onOpenInventory,
  onOpenReports,
  onOpenBackup,
}: DashboardScreenProps) {
  const { t } = useI18n();
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await getDashboardSummary(detail.business.id);
      setSummary(data);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [detail.business.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const currency = detail.settings.currency;
  const totalBalance = summary
    ? summary.totalBalanceCentavos
    : detail.accounts.reduce((sum, a) => sum + a.balanceCentavos, 0);
  const balances = summary ? summary.balances : detail.accounts;
  const negativeAccounts = balances.filter((a) => a.balanceCentavos < 0);

  return (
    <div className="screen-pad stack-12">
      <ErrorBanner message={error} />
      {negativeAccounts.length > 0 ? (
        <button
          type="button"
          className="warn-banner"
          style={{ textAlign: "left", cursor: "pointer", width: "100%" }}
          onClick={onOpenCashBank}
        >
          <strong>{t("Negative balance:")}</strong>{" "}
          {negativeAccounts.map((a) => `${a.name} (${formatCentavos(a.balanceCentavos, currency)})`).join(", ")}{t(". Tap to review or add capital in Cash and Bank.")}
        </button>
      ) : null}

      <div
        style={{
          background: "#0B1D40",
          color: "#FFFFFF",
          borderRadius: 16,
          padding: 16,
          display: "grid",
          gap: 12,
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10 }}>
          <div>
            <div style={{ fontSize: 12, opacity: 0.78 }}>{t("Today's sales")}</div>
            <div style={{ fontSize: 30, fontWeight: 800, marginTop: 2, fontVariantNumeric: "tabular-nums" }}>
              {formatCentavos(summary?.todaySalesCentavos ?? 0, currency)}
            </div>
            <div style={{ fontSize: 12, opacity: 0.75, marginTop: 2 }}>
              {t((summary?.todaySalesCount ?? 0) === 1 ? "{0} sale today" : "{0} sales today", { "0": summary?.todaySalesCount ?? 0 })}
            </div>
          </div>
          <button
            type="button"
            onClick={onNewSale}
            style={{
              background: "#FFC501",
              color: "#0B1D40",
              border: "none",
              borderRadius: 12,
              padding: "10px 14px",
              fontWeight: 800,
              fontSize: 13,
              cursor: "pointer",
            }}
          >
            {t("New sale")}
          </button>
        </div>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gap: 10,
            paddingTop: 12,
            borderTop: "1px solid rgba(255,255,255,0.16)",
          }}
        >
          <button
            type="button"
            onClick={onOpenReports}
            style={{
              background: "transparent",
              border: "none",
              padding: 0,
              textAlign: "left",
              color: "inherit",
              cursor: "pointer",
            }}
          >
            <div style={{ fontSize: 11, opacity: 0.72 }}>{t("This month's sales")}</div>
            <div style={{ fontSize: 16, fontWeight: 700, marginTop: 2, fontVariantNumeric: "tabular-nums" }}>
              {formatCentavos(summary?.monthSalesCentavos ?? 0, currency)}
            </div>
          </button>
          <button
            type="button"
            onClick={onOpenReports}
            style={{
              background: "transparent",
              border: "none",
              padding: 0,
              textAlign: "left",
              color: "inherit",
              cursor: "pointer",
            }}
          >
            <div style={{ fontSize: 11, opacity: 0.72 }}>{t("This month's tubo")}</div>
            <div
              style={{
                fontSize: 16,
                fontWeight: 700,
                marginTop: 2,
                color: "#FFC501",
                fontVariantNumeric: "tabular-nums",
              }}
            >
              {formatCentavos(summary?.monthNetProfitCentavos ?? 0, currency)}
            </div>
          </button>
        </div>
      </div>

      <div className="card" style={{ padding: "4px 14px" }}>
        <KV k={t("Money received today")} v={formatCentavos(summary?.todayReceivedCentavos ?? 0, currency)} />
        <KV k={t("Money received this month")} v={formatCentavos(summary?.monthReceivedCentavos ?? 0, currency)} />
        <button
          type="button"
          className="row-btn"
          style={{ padding: "10px 0" }}
          onClick={onOpenPending}
          disabled={!onOpenPending}
        >
          <span>
            
            {t("Still owed by customers (utang)")}
            <div className="muted">
              {t((summary?.pendingPaymentsCount ?? 0) === 1 ? "{0} unpaid sale · tap to view" : "{0} unpaid sales · tap to view", { "0": summary?.pendingPaymentsCount ?? 0 })}
            </div>
          </span>
          <strong style={{ whiteSpace: "nowrap" }}>{formatCentavos(summary?.pendingPaymentsCentavos ?? 0, currency)}</strong>
        </button>
      </div>

      {summary?.backupOverdue && onOpenBackup ? (
        <div
          className="card"
          style={{
            padding: "12px 14px",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 10,
            borderColor: "#FFC501",
          }}
        >
          <div>
            <div style={{ fontWeight: 700, fontSize: 13 }}>{t("Backup reminder")}</div>
            <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
              {summary.lastBackupAt
                ? t("Last backup: {0}", { "0": summary.lastBackupAt.slice(0, 10) })
                : t("You have not saved a backup yet.")}
            </div>
          </div>
          <button
            type="button"
            className="chip"
            onClick={onOpenBackup}
            style={{ fontWeight: 700 }}
          >
            
            {t("Back up")}
          </button>
        </div>
      ) : null}

      <div>
        <SectionLabel>{t("Balances")}</SectionLabel>
        <div className="card">
          {balances.map((acc) => (
            <button
              key={acc.id}
              type="button"
              className="row-btn"
              onClick={onOpenCashBank}
              style={{ justifyContent: "space-between" }}
            >
              <span style={{ fontWeight: 500 }}>{acc.name}</span>
              <span style={{ fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>
                {formatCentavos(acc.balanceCentavos, currency)}
              </span>
            </button>
          ))}
          <KV k={t("Total")} v={formatCentavos(totalBalance, currency)} strong />
        </div>
      </div>

      <div>
        <SectionLabel>{t("Inventory")}</SectionLabel>
        <div className="card">
          <button
            type="button"
            className="row-btn"
            onClick={onOpenInventory}
            style={{ display: "flex", flexDirection: "column", alignItems: "stretch", gap: 8, textAlign: "left", width: "100%" }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, width: "100%" }}>
              <span>{t("Inventory value at cost")}</span>
              <span style={{ fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
                {formatCentavos(summary?.inventoryValueCentavos ?? 0, currency)}
              </span>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <span
                className={(summary?.outOfStockCount ?? 0) > 0 ? "status-badge danger" : "status-badge"}
              >
                {summary?.outOfStockCount ?? 0}  {t("out of stock")}
              </span>
              <span
                className={(summary?.lowStockCount ?? 0) > 0 ? "status-badge warn" : "status-badge"}
              >
                {summary?.lowStockCount ?? 0}  {t("low stock")}
              </span>
            </div>
          </button>
        </div>
      </div>

      <div>
        <SectionLabel>{t("Latest sales")}</SectionLabel>
        <div className="card">
          {loading ? (
            <div style={{ padding: 14 }} className="muted">
              
              {t("Loading dashboard...")}
            </div>
          ) : !summary || summary.recentSales.length === 0 ? (
            <div style={{ padding: 18, textAlign: "center" }}>
              <div style={{ fontWeight: 600, fontSize: 14 }}>{t("No sales yet")}</div>
              <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
                
                {t("Record your first sale to see totals and tubo here.")}
              </div>
            </div>
          ) : (
            summary.recentSales.map((s) => (
              <button
                key={s.id}
                type="button"
                className="row-btn"
                onClick={() => onOpenSale(s.id)}
                style={{ justifyContent: "space-between", alignItems: "center" }}
              >
                <div style={{ textAlign: "left" }}>
                  <div style={{ fontWeight: 600, fontSize: 14 }}>
                    
                    {t("Sale #")}{s.receiptNo}
                    {s.itemsPreview ? ` · ${s.itemsPreview}` : ""}
                  </div>
                  <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                    {s.localDate} · {t(s.itemCount === 1 ? "{0} item" : "{0} items", { "0": s.itemCount })}
                  </div>
                </div>
                <div style={{ textAlign: "right" }}>
                  <div style={{ fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
                    {formatCentavos(s.totalCentavos, currency)}
                  </div>
                  {s.status === "voided" ? (
                    <span className="status-badge">{t("Voided")}</span>
                  ) : null}
                </div>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
