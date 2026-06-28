import { describe, it, expect } from "bun:test";
import {
  runWithTenant,
  runWithoutTenant,
  getTenantId,
  requireTenantId,
  hasTenantContext,
  isUnscoped,
} from "../src/context.js";
import { MissingTenantContextError } from "../src/errors.js";

describe("tenant context", () => {
  it("has no tenant id outside any context", () => {
    expect(getTenantId()).toBeUndefined();
    expect(hasTenantContext()).toBe(false);
  });

  it("exposes the tenant id inside runWithTenant", () => {
    runWithTenant("t1", () => {
      expect(getTenantId()).toBe("t1");
      expect(hasTenantContext()).toBe(true);
      expect(requireTenantId()).toBe("t1");
    });
  });

  it("clears the context after runWithTenant returns", () => {
    runWithTenant("t1", () => {});
    expect(getTenantId()).toBeUndefined();
  });

  it("requireTenantId throws without context", () => {
    expect(() => requireTenantId()).toThrow(MissingTenantContextError);
  });

  it("runWithoutTenant is unscoped and carries no tenant id", () => {
    runWithoutTenant(() => {
      expect(isUnscoped()).toBe(true);
      expect(getTenantId()).toBeUndefined();
    });
  });

  it("nested runWithTenant overrides the inner scope only", () => {
    runWithTenant("outer", () => {
      runWithTenant("inner", () => expect(getTenantId()).toBe("inner"));
      expect(getTenantId()).toBe("outer");
    });
  });
});
