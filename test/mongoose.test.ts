import { describe, it, expect } from "bun:test";
import { Schema } from "mongoose";
import { runWithTenant, runWithoutTenant } from "../src/context.js";
import {
  tenantScopePlugin,
  resolveTenantScope,
} from "../src/adapters/mongoose.js";
import { MissingTenantContextError } from "../src/errors.js";

describe("resolveTenantScope", () => {
  it("returns the tenant id inside a context", () => {
    runWithTenant("t1", () => expect(resolveTenantScope()).toBe("t1"));
  });

  it("throws without context when not allowed", () => {
    expect(() => resolveTenantScope(false)).toThrow(MissingTenantContextError);
  });

  it("returns null without context when allowUnscoped is true", () => {
    expect(resolveTenantScope(true)).toBeNull();
  });

  it("returns null inside runWithoutTenant even when not allowed", () => {
    runWithoutTenant(() => expect(resolveTenantScope(false)).toBeNull());
  });
});

describe("tenantScopePlugin", () => {
  it("adds the tenant field with the default key", () => {
    const schema = new Schema({ name: String });
    schema.plugin(tenantScopePlugin);
    expect(schema.path("tenantId")).toBeDefined();
  });

  it("respects a custom tenantKey", () => {
    const schema = new Schema({ name: String });
    schema.plugin(tenantScopePlugin, { tenantKey: "ownerId" });
    expect(schema.path("ownerId")).toBeDefined();
  });

  it("does not add a field when addField is false", () => {
    const schema = new Schema({ name: String });
    schema.plugin(tenantScopePlugin, { addField: false });
    expect(schema.path("tenantId")).toBeUndefined();
  });
});
