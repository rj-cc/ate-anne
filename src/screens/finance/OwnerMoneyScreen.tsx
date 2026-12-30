import { useCallback, useEffect, useState, type FormEvent } from "react";
import { CorrectionPreviewBox } from "../../components/CorrectionPreviewBox";
import { InsufficientFundsSheet } from "../../components/InsufficientFundsSheet";
import { ErrorBanner, KV, ModalSheet, Note, SectionLabel, formatCentavos, useSubmitLock } from "../../components/Ui";
import { extractErrorMessage, type Account } from "../../ipc/business";
import { extractInsufficientFunds, type InsufficientFundsDetails } from "../../ipc/client";
import { correctOwnerEntry, type CorrectionResult } from "../../ipc/corrections";
import {
  checkVoidBalanceImpact,
  getOwnerMoney,
  recordOwnerEntry,
  voidOwnerEntry,
  type OwnerEntryRecord,
  type OwnerMoneyOverview,
  type VoidBalanceWarning,
} from "../../ipc/finance";
import { centavosToInput, parseMoneyToCentavos } from "../../ipc/inventory";

export function OwnerMoneyScreen({
  businessId,
  currency,
  accounts,
  onMutated,
}: {
  businessId: number;
  currency: string;
  accounts: Account[];
  onMutated: () => void;
}) {
  const [data, setData] = useState<OwnerMoneyOverview | null>(null);
  const { busy, runLocked } = useSubmitLock();
  const [error, setError] = useState("");
  const [direction, setDirection] = useState<"withdrawal" | "contribution" | null>(null);
  const [amount, setAmount] = useState("");
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? 0);
  const [tag, setTag] = useState("");
  const [note, setNote] = useState("");
  const [modalErr, setModalErr] = useState("");
  const [insufficient, setInsufficient] = useState<{ message: string; details: InsufficientFundsDetails } | null>(null);

  // Correction modal
  const [editEntry, setEditEntry] = useState<OwnerEntryRecord | null>(null);
  const [eDir, setEDir] = useState<"withdrawal" | "contribution">("withdrawal");
  const [eAmt, setEAmt] = useState("");
  const [eAcct, setEAcct] = useState(accounts[0]?.id ?? 0);
  const [eTag, setETag] = useState("");
  const [eNote, setENote] = useState("");
  const [eDate, setEDate] = useState("");
  const [eReason, setEReason] = useState("");
  const [ePreview, setEPreview] = useState<CorrectionResult | null>(null);
  const [eErr, setEErr] = useState("");
  const [eReqId, setEReqId] = useState("");

  // Void confirm with warning
  const [voidId, setVoidId] = useState<number | null>(null);
  const [voidWarns, setVoidWarns] = useState<VoidBalanceWarning[]>([]);

  const load = useCallback(async () => {
    setError("");
    try {
      setData(await getOwnerMoney(businessId));
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  }, [businessId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!direction) return;
    setModalErr("");
    const amt = parseMoneyToCentavos(amount);
    if (amt === null || amt <= 0) {
      setModalErr("Enter an amount greater than zero.");
      return;
    }
    await runLocked(async () => {
      try {
        await recordOwnerEntry({
          businessId,
          direction,
          accountId,
          amountCentavos: amt,
          tag: tag.trim() || undefined,
          note: note.trim() || undefined,
        });
        setDirection(null);
        await load();
        onMutated();
      } catch (err) {
        const inf = extractInsufficientFunds(err);
        if (inf) setInsufficient(inf);
        else setModalErr(extractErrorMessage(err));
      }
    });
  };

  const openVoid = async (id: number) => {
    setVoidId(id);
    setVoidWarns([]);
    try {
      setVoidWarns(await checkVoidBalanceImpact(businessId, "owner_entries", id));
    } catch {
      // Non-fatal
    }
  };

  const confirmVoid = async () => {
    if (voidId === null) return;
    await runLocked(async () => {
      setError("");
      try {
        await voidOwnerEntry(businessId, voidId);
        setVoidId(null);
        await load();
        onMutated();
      } catch (err) {
        setError(extractErrorMessage(err));
        setVoidId(null);
      }
    });
  };

  const openCorrect = (en: OwnerEntryRecord) => {
    setEditEntry(en);
    setEDir(en.direction);
    setEAmt(centavosToInput(en.amountCentavos));
    setEAcct(en.accountId);
    setETag(en.tag ?? "");
    setENote(en.note ?? "");
    setEDate(en.localDate);
    setEReason("");
    setEPreview(null);
    setEErr("");
    setEReqId("own-" + String(Date.now()) + "-" + String(Math.random()).slice(2, 8));
  };

  const runCorrect = async (dryRun: boolean) => {
    if (!editEntry) return;
    setEErr("");
    const amt = parseMoneyToCentavos(eAmt);
    if (amt === null || amt <= 0) { setEErr("Enter an amount greater than zero."); return; }
    await runLocked(async () => {
      try {
        const res = await correctOwnerEntry({
          businessId,
          entryId: editEntry.id,
          dryRun,
          requestId: eReqId,
          reason: eReason.trim() || undefined,
          replacement: {
            businessId,
            direction: eDir,
            accountId: eAcct,
            amountCentavos: amt,
            tag: eTag.trim() || undefined,
            note: eNote.trim() || undefined,
            localDate: eDate || undefined,
          },
        });
        if (dryRun) {
          setEPreview(res);
        } else {
          setEditEntry(null);
          await load();
          onMutated();
        }
      } catch (err) {
        const inf = extractInsufficientFunds(err);
        if (inf) setInsufficient(inf);
        else setEErr(extractErrorMessage(err));
      }
    });
  };

  return (
    <div className="screen-pad">
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
        <button
          type="button"
          className="big-btn primary"
          onClick={() => {
            setModalErr("");
            setAmount("");
            setTag("");
            setNote("");
            setDirection("withdrawal");
          }}
        >
          − Withdrawal
        </button>
        <button
          type="button"
          className="big-btn"
          onClick={() => {
            setModalErr("");
            setAmount("");
            setTag("");
            setNote("");
            setDirection("contribution");
          }}
        >
          + Contribution
        </button>
      </div>

      <Note>
        Owner withdrawals and capital contributions move money in or out of accounts without changing
        business profit.
      </Note>
      <ErrorBanner message={error} />

      {data ? (
        <>
          <SectionLabel>Totals (posted)</SectionLabel>
          <div className="card">
            <KV k="Total withdrawals" v={formatCentavos(data.totalWithdrawalsCentavos, currency)} />
            <KV k="Total contributions" v={formatCentavos(data.totalContributionsCentavos, currency)} />
          </div>

          <SectionLabel>Entries ({data.entries.length})</SectionLabel>
          {data.entries.length === 0 ? (
            <Note>No owner withdrawals or contributions recorded yet.</Note>
          ) : (
            <div className="card">
              {data.entries.map((en) => (
                <div key={en.id} className="row-btn static">
                  <div>
                    <div style={{ fontWeight: 600 }}>
                      {en.direction === "withdrawal" ? "Owner withdrawal" : "Owner contribution"}
                      {en.status === "voided" ? " · VOIDED" : ""}
                    </div>
                    <div className="muted">
                      {en.localDate} · {en.accountName}
                      {en.tag ? " · " + en.tag : ""}
                      {en.note ? " · " + en.note : ""}
                    </div>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <strong>
                      {en.direction === "withdrawal" ? "−" : "+"}
                      {formatCentavos(en.amountCentavos, currency)}
                    </strong>
                    {en.status === "posted" ? (
                      <>
                        <button type="button" className="chip" disabled={busy} onClick={() => openCorrect(en)}>
                          Correct
                        </button>
                        <button type="button" className="chip" disabled={busy} onClick={() => void openVoid(en.id)}>
                          Void
                        </button>
                      </>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      ) : null}

      {direction ? (
        <ModalSheet
          title={direction === "withdrawal" ? "Record owner withdrawal" : "Add owner capital"}
          onClose={() => setDirection(null)}
        >
          <form onSubmit={(e) => void handleSave(e)}>
            <label className="field-label">
              Amount ({currency})
              <input className="field-input" type="number" min={0} step="0.01" inputMode="decimal" value={amount} autoFocus onChange={(e) => setAmount(e.target.value)} />
            </label>
            <label className="field-label">
              Account
              <select className="field-input" value={accountId} onChange={(e) => setAccountId(Number(e.target.value))}>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({formatCentavos(a.balanceCentavos, currency)})
                  </option>
                ))}
              </select>
            </label>
            <label className="field-label">
              Tag (optional)
              <input className="field-input" value={tag} placeholder="e.g. household, capital" onChange={(e) => setTag(e.target.value)} />
            </label>
            <label className="field-label">
              Note (optional)
              <input className="field-input" value={note} onChange={(e) => setNote(e.target.value)} />
            </label>
            <ErrorBanner message={modalErr} />
            <div className="row-actions">
              <button type="button" className="big-btn" onClick={() => setDirection(null)} disabled={busy}>Cancel</button>
              <button type="submit" className="big-btn primary" disabled={busy}>{busy ? "Saving..." : "Save"}</button>
            </div>
          </form>
        </ModalSheet>
      ) : null}

      {editEntry ? (
        <ModalSheet title="Correct owner entry" subtitle="Preview balance changes before saving." onClose={() => setEditEntry(null)}>
          <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 10 }}>
            <ErrorBanner message={eErr} />
            <div style={{ display: "flex", gap: 8 }}>
              <button type="button" className={eDir === "withdrawal" ? "chip active" : "chip"} onClick={() => { setEDir("withdrawal"); setEPreview(null); }}>Withdrawal</button>
              <button type="button" className={eDir === "contribution" ? "chip active" : "chip"} onClick={() => { setEDir("contribution"); setEPreview(null); }}>Contribution</button>
            </div>
            <label className="field-label">
              <span>Amount ({currency})</span>
              <input className="field-input" inputMode="decimal" value={eAmt} onChange={(e) => { setEAmt(e.target.value); setEPreview(null); }} />
            </label>
            <label className="field-label">
              <span>Account</span>
              <select className="field-input" value={eAcct} onChange={(e) => { setEAcct(Number(e.target.value)); setEPreview(null); }}>
                {!accounts.some((a) => a.id === eAcct) ? (
                  <option value={eAcct}>{editEntry.accountName} (archived)</option>
                ) : null}
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </label>
            <label className="field-label">
              <span>Date</span>
              <input type="date" className="field-input" value={eDate} onChange={(e) => { setEDate(e.target.value); setEPreview(null); }} />
            </label>
            <label className="field-label">
              <span>Tag</span>
              <input className="field-input" value={eTag} onChange={(e) => { setETag(e.target.value); setEPreview(null); }} />
            </label>
            <label className="field-label">
              <span>Note</span>
              <input className="field-input" value={eNote} onChange={(e) => { setENote(e.target.value); setEPreview(null); }} />
            </label>
            <label className="field-label">
              <span>Reason (optional)</span>
              <input className="field-input" value={eReason} onChange={(e) => setEReason(e.target.value)} />
            </label>
            {ePreview ? <CorrectionPreviewBox preview={ePreview} currency={currency} /> : null}
            <div className="row-actions">
              <button type="button" className="big-btn" disabled={busy} onClick={() => setEditEntry(null)}>Cancel</button>
              {!ePreview ? (
                <button type="button" className="big-btn primary" disabled={busy} onClick={() => void runCorrect(true)}>{busy ? "Checking..." : "Preview changes"}</button>
              ) : (
                <button type="button" className="big-btn primary" disabled={busy} onClick={() => void runCorrect(false)}>{busy ? "Saving..." : "Save correction"}</button>
              )}
            </div>
          </div>
        </ModalSheet>
      ) : null}

      {voidId !== null ? (
        <ModalSheet title="Void this entry?" subtitle="Reverses this owner money movement." onClose={() => setVoidId(null)}>
          {voidWarns.length > 0 ? (
            <div className="warn-banner" style={{ marginTop: 10 }}>
              <strong>Heads up:</strong> Voiding will make{" "}
              {voidWarns.map((w) => `${w.accountName} negative (${formatCentavos(w.afterBalanceCentavos, currency)})`).join(", ")}.
            </div>
          ) : null}
          <div className="row-actions" style={{ marginTop: 14 }}>
            <button type="button" className="big-btn" disabled={busy} onClick={() => setVoidId(null)}>Cancel</button>
            <button type="button" className="big-btn danger" disabled={busy} onClick={() => void confirmVoid()}>{busy ? "Voiding..." : "Confirm void"}</button>
          </div>
        </ModalSheet>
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
            onMutated();
          }}
        />
      ) : null}
    </div>
  );
}
