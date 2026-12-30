import { invokeCommand } from "./client";

export interface Business {
  id: number;
  name: string;
  status: "active" | "archived";
  createdAt: string;
  archivedAt: string | null;
}

export interface BusinessSettings {
  businessId: number;
  currency: string;
  lowStockDefault: number;
  lowStockKiloDefault: number;
  receiptFooter: string;
}

export interface Account {
  id: number;
  businessId: number;
  name: string;
  kind: "cash" | "ewallet" | "bank";
  balanceCentavos: number;
  sortOrder: number;
  archivedAt: string | null;
}

export interface BusinessDetail {
  business: Business;
  settings: BusinessSettings;
  accounts: Account[];
}

export interface StartupState {
  activeBusiness: BusinessDetail | null;
  businesses: Business[];
  theme: "system" | "light" | "dark";
  dateFormat: string;
}

export interface CreateBusinessInput {
  name: string;
  currency?: string;
  lowStockDefault?: number;
  lowStockKiloDefault?: number;
  receiptFooter?: string;
}

export interface UpdateBusinessInput {
  businessId: number;
  name: string;
  currency?: string;
  lowStockDefault?: number;
  lowStockKiloDefault?: number;
  receiptFooter?: string;
}

export function extractErrorMessage(err: unknown): string {
  if (typeof err === "string") return err;
  if (err && typeof err === "object") {
    const obj = err as { message?: unknown };
    if (typeof obj.message === "string" && obj.message.trim().length > 0) {
      return obj.message;
    }
  }
  return "Something went wrong. Please try again.";
}

export function getStartupState(): Promise<StartupState> {
  return invokeCommand<StartupState>("get_startup_state");
}

export function listBusinesses(includeArchived = true): Promise<Business[]> {
  return invokeCommand<Business[]>("list_businesses", { includeArchived });
}

export function createBusiness(input: CreateBusinessInput): Promise<BusinessDetail> {
  return invokeCommand<BusinessDetail>("create_business", { input });
}

export function updateBusiness(input: UpdateBusinessInput): Promise<BusinessDetail> {
  return invokeCommand<BusinessDetail>("update_business", { input });
}

export function archiveBusiness(businessId: number): Promise<Business> {
  return invokeCommand<Business>("archive_business", { businessId });
}

export function restoreBusiness(businessId: number): Promise<BusinessDetail> {
  return invokeCommand<BusinessDetail>("restore_business", { businessId });
}

export function switchBusiness(businessId: number): Promise<BusinessDetail> {
  return invokeCommand<BusinessDetail>("switch_business", { businessId });
}

export function setAppTheme(theme: "system" | "light" | "dark"): Promise<string> {
  return invokeCommand<string>("set_app_theme", { theme });
}

export function getAppLanguage(): Promise<string> {
  return invokeCommand<string>("get_app_language");
}

export function setAppLanguage(language: "en" | "fil"): Promise<string> {
  return invokeCommand<string>("set_app_language", { language });
}
