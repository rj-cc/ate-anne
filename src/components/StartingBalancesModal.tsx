import { useState } from "react";
import type { Account } from "../ipc/business";
import { setStartingBalances } from "../ipc/finance";
import { parseMoneyToCentavos } from "../ipc/inventory";
import { ErrorBanner, ModalSheet, useSubmitLock } from "./Ui";
import { useI18n } from "../i18n";

export function StartingBalancesModal({
  businessId,
  businessName,
  currency,
  accounts,
  onDone,
}: {
  businessId: number;
  businessName: string;
  currency: string;
  accounts: Account[];
  onDone: () => void;
}) {
  const { t } = useI18n();
  const [values, setValues] = useState<Record<number, string>>({});
  const [err, setErr] = useState("");
  const { busy, runLocked } = useSubmitLock();

  async function save() {
    setErr("");
    const entries: { accountId: number; amountCentavos: number }[] = [];
    for (const acc of accounts) {
      const raw = (values[acc.id] ?? "").trim();
      if (!raw) continue;
      const c = parseMoneyToCentavos(raw);
      if (c === null || c < 0) {
        setErr(t("Enter a valid amount for {0}.", { "0": acc.name }));
        return;
      }
      if (c > 0) entries.push({ accountId: acc.id, amountCentavos: c });
    }
    if (entries.length === 0) {
      onDone();
      return;
    }
    await runLocked(async () => {
      try {
        await setStartingBalances({ businessId, entries });
        onDone();
      } catch (e) {
        setErr(typeof e === "string" ? e : (e as { message?: string })?.message ?? t("Could not save starting balances."));
      }
    });
  }

  return (
    <ModalSheet
      title={t("Starting balances")}
      subtitle={t("How much money does {0} have now? Leave blank to start at 0.", { "0": businessName })}
      onClose={onDone}
    >
      <div style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 10 }}>
        <ErrorBanner message={err} />
        {accounts.map((acc) => (
          <label className="field-label" key={acc.id}>
            <span>{acc.name} ({currency})</span>
            <input
              className="field-input"
              inputMode="decimal"
              value={values[acc.id] ?? ""}
              onChange={(e) => setValues((prev) => ({ ...prev, [acc.id]: e.target.value }))}
              placeholder="0"
            />
          </label>
        ))}
        <div style={{ display: "flex", gap: 8, marginTop: 6 }}>
          <button
            type="button"
            className="big-btn"
            style={{ flex: 1 }}
            disabled={busy}
            onClick={onDone}
          >
            
            {t("Skip (start at ₱0)")}
          </button>
          <button
            type="button"
            className="big-btn primary"
            style={{ flex: 1 }}
            disabled={busy}
            onClick={save}
          >
            {busy ? t("Saving...") : t("Save balances")}
          </button>
        </div>
      </div>
    </ModalSheet>
  );
}
