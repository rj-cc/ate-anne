import { useI18n } from "../i18n";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

declare global {
  interface Window {
    __ateAnneCloseActiveModal?: (() => void) | null;
    __ateAnneHandleBack?: () => boolean;
  }
}

export function useSubmitLock() {
  const lockRef = useRef(false);
  const [busy, setBusy] = useState(false);

  const runLocked = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    if (lockRef.current) return undefined;
    lockRef.current = true;
    setBusy(true);
    try {
      return await fn();
    } finally {
      lockRef.current = false;
      setBusy(false);
    }
  }, []);

  return { busy, runLocked };
}

export function formatCentavos(centavos: number, currency = "PHP"): string {
  const negative = centavos < 0;
  const abs = Math.abs(centavos);
  const whole = Math.floor(abs / 100);
  const frac = abs % 100;
  const formattedWhole = whole.toLocaleString("en-PH");
  const prefix = currency === "PHP" ? "₱" : currency + " ";
  const sign = negative ? "−" : "";
  if (frac === 0) {
    return sign + prefix + formattedWhole;
  }
  return sign + prefix + formattedWhole + "." + String(frac).padStart(2, "0");
}

export function formatDeduction(centavos: number, currency = "PHP"): string {
  if (centavos <= 0) return formatCentavos(0, currency);
  return "−" + formatCentavos(centavos, currency);
}

export function accountKindLabel(kind: string): string {
  if (kind === "ewallet") return "e-wallet";
  return kind;
}

export function SectionLabel({ children }: { children: ReactNode }) {
  return <div className="section-label">{children}</div>;
}

export function Note({ children }: { children: ReactNode }) {
  return <div className="note-box">{children}</div>;
}

export function ErrorBanner({ message }: { message: string }) {
  const { translateError } = useI18n();
  if (!message) return null;
  return <div className="error-banner">{translateError(message)}</div>;
}

export function KV({ k, v, strong }: { k: string; v: string; strong?: boolean }) {
  return (
    <div className={strong ? "kv-row strong" : "kv-row"}>
      <span>{k}</span>
      <span style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>{v}</span>
    </div>
  );
}

export function ModalSheet({
  title,
  subtitle,
  onClose,
  children,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    window.__ateAnneCloseActiveModal = onClose;
    return () => {
      if (window.__ateAnneCloseActiveModal === onClose) {
        window.__ateAnneCloseActiveModal = null;
      }
    };
  }, [onClose]);

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-sheet">
        <h2 className="modal-title">{title}</h2>
        {subtitle ? <div className="muted">{subtitle}</div> : null}
        {children}
      </div>
    </div>
  );
}
