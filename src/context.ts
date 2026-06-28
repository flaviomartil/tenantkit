import { AsyncLocalStorage } from "node:async_hooks";
import {
  InvalidTenantIdError,
  MissingTenantContextError,
} from "./errors.js";

interface TenantStore {
  tenantId?: string;
  unscoped?: boolean;
}

const storage = new AsyncLocalStorage<TenantStore>();

export function coerceTenantId(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }

  if (typeof value === "object" && value !== null) {
    const toString = value.toString;
    if (
      typeof toString === "function" &&
      toString !== Object.prototype.toString &&
      toString !== Array.prototype.toString
    ) {
      return toString.call(value);
    }
  }

  throw new InvalidTenantIdError();
}

export function runWithTenant<T>(
  tenantId: string | { toString(): string },
  fn: () => T
): T {
  return storage.run({ tenantId: coerceTenantId(tenantId) }, fn);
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
