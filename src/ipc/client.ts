import { invoke } from "@tauri-apps/api/core";

declare global {
  interface Window {
    __ATE_ANNE_TEST_BRIDGE__?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
  }
}

export interface InsufficientFundsDetails {
  accountId: number;
  accountName: string;
  availableCentavos: number;
  requiredCentavos: number;
  shortfallCentavos: number;
}

export function extractInsufficientFunds(err: unknown): {
  message: string;
  details: InsufficientFundsDetails;
} | null {
  if (!err) return null;
  let obj: Record<string, unknown> | null = null;
  if (err instanceof Error) {
    try {
      const parsed = JSON.parse(err.message);
      if (parsed && typeof parsed === "object") obj = parsed as Record<string, unknown>;
    } catch {
      return null;
    }
  } else if (typeof err === "object") {
    obj = err as Record<string, unknown>;
  } else if (typeof err === "string") {
    try {
      const parsed = JSON.parse(err);
      if (parsed && typeof parsed === "object") obj = parsed as Record<string, unknown>;
    } catch {
      return null;
    }
  }
  if (!obj) return null;
  if (obj.code === "INSUFFICIENT_FUNDS" && obj.details && typeof obj.details === "object") {
    return {
      message: typeof obj.message === "string" ? obj.message : "Not enough money in this account.",
      details: obj.details as InsufficientFundsDetails,
    };
  }
  return null;
}

export async function invokeCommand<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (import.meta.env.DEV && typeof window !== "undefined" && window.__ATE_ANNE_TEST_BRIDGE__) {
    return (await window.__ATE_ANNE_TEST_BRIDGE__(cmd, args)) as T;
  }
  return invoke<T>(cmd, args);
}
