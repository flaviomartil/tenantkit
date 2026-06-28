import { describe, it, expect } from "bun:test";
import { Schema, Types } from "mongoose";
import { runWithTenant, runWithoutTenant, coerceTenantId } from "../src/context.js";
import {
  tenantScopePlugin,
  resolveTenantScope,
  castTenantId,
  forceStamp,
  sanitizeUpdate,
  scopeBulkOps,
  injectAggregateMatch,
} from "../src/adapters/mongoose.js";
import { MissingTenantContextError, InvalidTenantIdError } from "../src/errors.js";

const HEX = "a".repeat(24);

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

describe("coerceTenantId", () => {
  it("passes a string through", () => {
    expect(coerceTenantId("t1")).toBe("t1");
  });
  it("calls toString on an ObjectId-like value", () => {
    const oid = new Types.ObjectId(HEX);
    expect(coerceTenantId(oid)).toBe(HEX);
  });
  it("rejects a plain object (NoSQL operator injection)", () => {
    expect(() => coerceTenantId({ $ne: null })).toThrow(InvalidTenantIdError);
  });
  it("rejects an array and null", () => {
    expect(() => coerceTenantId(["x"])).toThrow(InvalidTenantIdError);
    expect(() => coerceTenantId(null)).toThrow(InvalidTenantIdError);
  });
});

describe("castTenantId", () => {
  it("casts a 24-hex id to ObjectId by default", () => {
    expect(castTenantId(HEX, "objectId")).toBeInstanceOf(Types.ObjectId);
  });
  it("keeps a non-hex id as string", () => {
    expect(castTenantId("tenant-1", "objectId")).toBe("tenant-1");
  });
  it("keeps a hex id as string when idType is string", () => {
    expect(castTenantId(HEX, "string")).toBe(HEX);
  });
});

describe("forceStamp", () => {
  it("overwrites any caller-supplied value", () => {
    const doc = { ownerId: "B", name: "x" };
    forceStamp(doc, "ownerId", "A");
    expect(doc.ownerId).toBe("A");
  });
});

describe("sanitizeUpdate", () => {
  it("forces the tenant key into $set", () => {
    expect(sanitizeUpdate({ $set: { name: "x" } }, "ownerId", "A")).toEqual({
      $set: { name: "x", ownerId: "A" },
    });
  });
  it("strips a caller attempt to reassign the tenant key via $set", () => {
    const out = sanitizeUpdate({ $set: { ownerId: "B" } }, "ownerId", "A");
    expect(out.$set).toEqual({ ownerId: "A" });
  });
  it("strips top-level, $unset and $rename of the tenant key", () => {
    const out = sanitizeUpdate(
      { ownerId: "B", $unset: { ownerId: "" }, $rename: { ownerId: "x" } },
      "ownerId",
      "A"
    );
    expect(out.ownerId).toBeUndefined();
    expect(out.$unset).toBeUndefined();
    expect(out.$rename).toBeUndefined();
    expect(out.$set).toEqual({ ownerId: "A" });
  });
});

describe("scopeBulkOps", () => {
  it("stamps insertOne documents", () => {
    const out = scopeBulkOps([{ insertOne: { document: { name: "x" } } }], "ownerId", "A");
    expect(out[0].insertOne).toEqual({ document: { name: "x", ownerId: "A" } });
  });
  it("injects the tenant filter into update and delete ops", () => {
    const out = scopeBulkOps(
      [{ deleteMany: { filter: {} } }, { updateOne: { filter: { _id: 1 }, update: {} } }],
      "ownerId",
      "A"
    );
    expect((out[0].deleteMany as any).filter).toEqual({ ownerId: "A" });
    expect((out[1].updateOne as any).filter).toEqual({ _id: 1, ownerId: "A" });
  });
  it("stamps replaceOne replacement and filter", () => {
    const out = scopeBulkOps([{ replaceOne: { filter: { _id: 1 }, replacement: { name: "x" } } }], "ownerId", "A");
    expect((out[0].replaceOne as any).filter).toEqual({ _id: 1, ownerId: "A" });
    expect((out[0].replaceOne as any).replacement).toEqual({ name: "x", ownerId: "A" });
  });
});

describe("injectAggregateMatch", () => {
  it("prepends a $match at index 0 in the normal case", () => {
    const pipeline: any[] = [{ $group: { _id: null } }];
    injectAggregateMatch(pipeline, "ownerId", "A");
    expect(pipeline[0]).toEqual({ $match: { ownerId: "A" } });
  });
  it("merges into $geoNear.query instead of unshifting", () => {
    const pipeline: any[] = [{ $geoNear: { near: [0, 0] } }];
    injectAggregateMatch(pipeline, "ownerId", "A");
    expect(pipeline[0].$geoNear.query).toEqual({ ownerId: "A" });
    expect(pipeline.length).toBe(1);
  });
  it("inserts at index 1 after a first-stage-only operator", () => {
    const pipeline: any[] = [{ $search: { text: {} } }];
    injectAggregateMatch(pipeline, "ownerId", "A");
    expect(pipeline[0].$search).toBeDefined();
    expect(pipeline[1]).toEqual({ $match: { ownerId: "A" } });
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
  it("adds a String field when idType is string", () => {
    const schema = new Schema({ name: String });
    schema.plugin(tenantScopePlugin, { tenantKey: "orgId", idType: "string" });
    expect(schema.path("orgId")?.instance).toBe("String");
  });
});
