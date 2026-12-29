import { invoke } from "@tauri-apps/api/core";

declare global {
  interface Window {
    __ATE_ANNE_TEST_BRIDGE__?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
  }
}

export async function invokeCommand<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (import.meta.env.DEV && typeof window !== "undefined" && window.__ATE_ANNE_TEST_BRIDGE__) {
    return (await window.__ATE_ANNE_TEST_BRIDGE__(cmd, args)) as T;
  }
  return invoke<T>(cmd, args);
}
