import { invokeCommand } from "./client";

export interface AppLockStatus {
  enabled: boolean;
  available: boolean;
  hasDeviceCredential: boolean;
  locked: boolean;
}

export interface AuthResult {
  authenticated: boolean;
  errorMessage?: string | null;
}

export function getLockStatus(): Promise<AppLockStatus> {
  return invokeCommand("get_lock_status");
}

export function authenticateBiometric(): Promise<AuthResult> {
  return invokeCommand("authenticate_biometric");
}

export function authenticateDeviceCredential(): Promise<AuthResult> {
  return invokeCommand("authenticate_device_credential");
}

export function setLockEnabled(enabled: boolean): Promise<AppLockStatus> {
  return invokeCommand("set_lock_enabled", { enabled });
}
