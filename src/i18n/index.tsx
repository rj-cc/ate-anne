import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { getAppLanguage, setAppLanguage } from "../ipc/business";
import { FIL_DICT, translateBackendErrorToFil } from "./fil";

export type AppLanguage = "en" | "fil";

interface I18nContextValue {
  lang: AppLanguage;
  setLang: (next: AppLanguage) => void;
  t: (en: string, vars?: Record<string, string | number>) => string;
  translateError: (msg: string) => string;
}

const STORAGE_KEY = "ate_anne_lang";

function readInitialLang(): AppLanguage {
  try {
    return localStorage.getItem(STORAGE_KEY) === "fil" ? "fil" : "en";
  } catch {
    return "en";
  }
}

const I18nContext = createContext<I18nContextValue>({
  lang: "en",
  setLang: () => {},
  t: (en) => en,
  translateError: (m) => m,
});

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<AppLanguage>(readInitialLang);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const saved = await getAppLanguage();
        if (alive && (saved === "en" || saved === "fil")) {
          setLangState(saved);
          try {
            localStorage.setItem(STORAGE_KEY, saved);
          } catch {
            // ignore
          }
        }
      } catch {
        // Fallback to localStorage
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const setLang = useCallback((next: AppLanguage) => {
    setLangState(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // ignore
    }
    void setAppLanguage(next).catch(() => {});
  }, []);

  const t = useCallback(
    (en: string, vars?: Record<string, string | number>): string => {
      let out = lang === "fil" ? (FIL_DICT[en] ?? en) : en;
      if (vars) {
        for (const [k, v] of Object.entries(vars)) {
          out = out.replaceAll(`{${k}}`, String(v));
        }
      }
      return out;
    },
    [lang],
  );

  const translateError = useCallback(
    (msg: string): string => {
      if (!msg || lang !== "fil") return msg;
      return translateBackendErrorToFil(msg);
    },
    [lang],
  );

  return (
    <I18nContext.Provider value={{ lang, setLang, t, translateError }}>
      {children}
    </I18nContext.Provider>
  );
}

export function useI18n() {
  return useContext(I18nContext);
}

export function LanguageSwitch({ compact = false }: { compact?: boolean }) {
  const { lang, setLang } = useI18n();
  return (
    <div
      role="group"
      aria-label="Language"
      style={{
        display: "inline-flex",
        gap: 4,
        background: "var(--surface-muted, rgba(127,127,127,0.12))",
        padding: 3,
        borderRadius: 999,
      }}
    >
      <button
        type="button"
        className={`chip ${lang === "en" ? "active" : ""}`}
        style={{ padding: compact ? "4px 10px" : "6px 12px", fontSize: compact ? 12 : 13, minHeight: 28 }}
        onClick={() => setLang("en")}
      >
        English
      </button>
      <button
        type="button"
        className={`chip ${lang === "fil" ? "active" : ""}`}
        style={{ padding: compact ? "4px 10px" : "6px 12px", fontSize: compact ? 12 : 13, minHeight: 28 }}
        onClick={() => setLang("fil")}
      >
        Filipino
      </button>
    </div>
  );
}
