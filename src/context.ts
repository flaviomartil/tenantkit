import { AsyncLocalStorage } from "node:async_hooks";
import { MissingTenantContextError } from "./errors.js";

interface TenantStore {
  tenantId?: string;
  unscoped?: boolean;
}

const storage = new AsyncLocalStorage<TenantStore>();

export function runWithTenant<T>(tenantId: string, fn: () => T): T {
  return storage.run({ tenantId }, fn);
}

export function runWithoutTenant<T>(fn: () => T): T {
  return storage.run({ unscoped: true }, fn);
}

export function getTenantId(): string | undefined {
  return storage.getStore()?.tenantId;
}

export function requireTenantId(): string {
  const tenantId = getTenantId();
  if (!tenantId) throw new MissingTenantContextError();
  return tenantId;
}

export function hasTenantContext(): boolean {
  return storage.getStore() !== undefined;
}

export function isUnscoped(): boolean {
  return storage.getStore()?.unscoped === true;
}
