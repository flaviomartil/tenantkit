import { describe, it, expect } from "bun:test";
import mongoose, { Schema } from "mongoose";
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
    const oid = new mongoose.Types.ObjectId(HEX);
    expect(coerceTenantId(oid)).toBe(HEX);
  });
  it("rejects a plain object", () => {
    expect(() => coerceTenantId({})).toThrow(InvalidTenantIdError);
  });
  it("rejects an operator injection object", () => {
    expect(() => coerceTenantId({ $ne: null })).toThrow(InvalidTenantIdError);
  });
  it("rejects an array", () => {
    expect(() => coerceTenantId([])).toThrow(InvalidTenantIdError);
  });
  it("rejects null", () => {
    expect(() => coerceTenantId(null)).toThrow(InvalidTenantIdError);
  });
  it("rejects undefined", () => {
    expect(() => coerceTenantId(undefined)).toThrow(InvalidTenantIdError);
  });
  it("rejects numbers", () => {
    expect(() => coerceTenantId(5)).toThrow(InvalidTenantIdError);
  });
});

describe("castTenantId", () => {
  it("casts a 24-hex id to ObjectId", () => {
    expect(castTenantId(HEX, "objectId")).toBeInstanceOf(mongoose.Types.ObjectId);
  });
  it("keeps a non-hex id as string for objectId mode", () => {
    expect(castTenantId("abc", "objectId")).toBe("abc");
  });
  it("keeps values as strings for string mode", () => {
    expect(castTenantId("abc", "string")).toBe("abc");
  });
});

describe("forceStamp", () => {
  it("overwrites any caller-supplied value", () => {
    const doc = { tenantId: "other", name: "x" };
    forceStamp(doc, "tenantId", "A");
    expect(doc.tenantId).toBe("A");
  });
  it("stamps an empty document", () => {
    const doc: Record<string, unknown> = {};
    forceStamp(doc, "tenantId", "A");
    expect(doc.tenantId).toBe("A");
  });
});

describe("sanitizeUpdate", () => {
  it("forces the tenant key into $set", () => {
    expect(sanitizeUpdate({ $set: { name: "x" } }, "tenantId", "A")).toEqual({
      $set: { name: "x", tenantId: "A" },
    });
  });
  it("strips a top-level tenant key and rewrites it into $set", () => {
    const out = sanitizeUpdate({ tenantId: "evil" }, "tenantId", "A");
    expect(out.tenantId).toBeUndefined();
    expect(out.$set).toEqual({ tenantId: "A" });
  });
  it("strips the tenant key from $unset", () => {
    const out = sanitizeUpdate({ $unset: { tenantId: 1 } }, "tenantId", "A");
    expect(out.$unset).toBeUndefined();
    expect(out.$set).toEqual({ tenantId: "A" });
  });
  it("strips tenant field renames from $rename", () => {
    const out = sanitizeUpdate(
      { $rename: { tenantId: "t2", other: "tenantId" } },
      "tenantId",
      "A"
    );
    expect(out.$rename).toBeUndefined();
    expect(out.$set).toEqual({ tenantId: "A" });
  });
  it("creates a new update when given null", () => {
    expect(sanitizeUpdate(null, "tenantId", "A")).toEqual({
      $set: { tenantId: "A" },
    });
  });
});

describe("scopeBulkOps", () => {
  it("stamps insertOne documents", () => {
    const ops = [{ insertOne: { document: { name: "x" } } }];
    const out = scopeBulkOps(ops, "tenantId", "A");
    expect(out[0]?.insertOne).toEqual({ document: { name: "x", tenantId: "A" } });
    expect(ops[0]?.insertOne).toEqual({ document: { name: "x" } });
  });
  it("injects the tenant filter into deleteMany", () => {
    const ops = [{ deleteMany: { filter: {} } }];
    const out = scopeBulkOps(ops, "tenantId", "A");
    const deleteMany = out[0]?.deleteMany as Record<string, unknown>;
    expect(deleteMany.filter).toEqual({ tenantId: "A" });
    expect(ops[0]?.deleteMany).toEqual({ filter: {} });
  });
  it("injects the tenant filter into updateOne", () => {
    const ops = [{ updateOne: { filter: { a: 1 }, update: { $set: { b: 2 } } } }];
    const out = scopeBulkOps(ops, "tenantId", "A");
    const updateOne = out[0]?.updateOne as Record<string, unknown>;
    expect(updateOne.filter).toEqual({ a: 1, tenantId: "A" });
    expect(ops[0]?.updateOne).toEqual({ filter: { a: 1 }, update: { $set: { b: 2 } } });
  });
  it("stamps replaceOne replacement and filter", () => {
    const ops = [{ replaceOne: { filter: {}, replacement: { name: "y" } } }];
    const out = scopeBulkOps(ops, "tenantId", "A");
    const replaceOne = out[0]?.replaceOne as Record<string, unknown>;
    expect(replaceOne.filter).toEqual({ tenantId: "A" });
    expect(replaceOne.replacement).toEqual({ name: "y", tenantId: "A" });
    expect(ops[0]?.replaceOne).toEqual({ filter: {}, replacement: { name: "y" } });
  });
});

describe("injectAggregateMatch", () => {
  it("prepends a $match at index 0 in the normal case", () => {
    const pipeline: Array<Record<string, unknown>> = [{ $group: { _id: null } }];
    injectAggregateMatch(pipeline, "tenantId", "A");
    expect(pipeline[0]).toEqual({ $match: { tenantId: "A" } });
  });
  it("merges into $geoNear.query instead of unshifting", () => {
    const pipeline: Array<Record<string, unknown>> = [
      { $geoNear: { near: [0, 0], distanceField: "d" } },
    ];
    injectAggregateMatch(pipeline, "tenantId", "A");
    const geoNear = pipeline[0]?.$geoNear as Record<string, unknown>;
    expect(geoNear.query).toEqual({ tenantId: "A" });
    expect(pipeline.length).toBe(1);
  });
  it("inserts at index 1 after a first-stage-only operator", () => {
    const pipeline: Array<Record<string, unknown>> = [
      { $search: { text: {} } },
      { $project: { name: 1 } },
    ];
    injectAggregateMatch(pipeline, "tenantId", "A");
    expect(pipeline[0].$search).toBeDefined();
    expect(pipeline[1]).toEqual({ $match: { tenantId: "A" } });
  });
  it("prepends a $match to an empty pipeline", () => {
    const pipeline: Array<Record<string, unknown>> = [];
    injectAggregateMatch(pipeline, "tenantId", "A");
    expect(pipeline[0]).toEqual({ $match: { tenantId: "A" } });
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
