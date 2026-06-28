import { Schema, Types } from "mongoose";
import { getTenantId, isUnscoped } from "../context.js";
import { MissingTenantContextError } from "../errors.js";

export interface MongooseTenantOptions {
  tenantKey?: string;
  allowUnscoped?: boolean;
  addField?: boolean;
  ref?: string;
  idType?: "objectId" | "string";
}

export function resolveTenantScope(allowUnscoped = false): string | null {
  if (isUnscoped()) return null;
  const tenantId = getTenantId();
  if (!tenantId) {
    if (allowUnscoped) return null;
    throw new MissingTenantContextError();
  }
  return tenantId;
}

const HEX24 = /^[a-f0-9]{24}$/i;

export function castTenantId(
  tenantId: string,
  idType: "objectId" | "string" = "objectId"
): string | Types.ObjectId {
  if (idType === "objectId" && HEX24.test(tenantId)) return new Types.ObjectId(tenantId);
  return tenantId;
}

type Dict = Record<string, unknown>;
type TenantValue = string | Types.ObjectId;

export function forceStamp(doc: Dict, tenantKey: string, value: TenantValue): void {
  doc[tenantKey] = value;
}

export function sanitizeUpdate(update: unknown, tenantKey: string, value: TenantValue): Dict {
  const u: Dict = update && typeof update === "object" ? { ...(update as Dict) } : {};
  delete u[tenantKey];
  for (const operator of ["$unset", "$rename"] as const) {
    const block = u[operator];
    if (block && typeof block === "object") {
      const copy: Dict = { ...(block as Dict) };
      delete copy[tenantKey];
      if (operator === "$rename") {
        for (const k of Object.keys(copy)) if (copy[k] === tenantKey) delete copy[k];
      }
      if (Object.keys(copy).length) u[operator] = copy;
      else delete u[operator];
    }
  }
  const set: Dict = u.$set && typeof u.$set === "object" ? { ...(u.$set as Dict) } : {};
  set[tenantKey] = value;
  u.$set = set;
  return u;
}

type BulkOp = Dict;

export function scopeBulkOps(ops: BulkOp[], tenantKey: string, value: TenantValue): BulkOp[] {
  return (ops ?? []).map((op) => {
    const insert = op.insertOne as { document?: Dict } | undefined;
    if (insert?.document) {
      return { insertOne: { document: { ...insert.document, [tenantKey]: value } } };
    }
    for (const k of ["updateOne", "updateMany", "deleteOne", "deleteMany", "replaceOne"] as const) {
      const o = op[k] as Dict | undefined;
      if (o) {
        const next: Dict = { ...o, filter: { ...((o.filter as Dict) ?? {}), [tenantKey]: value } };
        const replacement = o.replacement as Dict | undefined;
        if (k === "replaceOne" && replacement) {
          next.replacement = { ...replacement, [tenantKey]: value };
        }
        return { [k]: next };
      }
    }
    return op;
  });
}

const FIRST_STAGE_ONLY = ["$search", "$searchMeta", "$vectorSearch", "$collStats", "$indexStats", "$documents"];

export function injectAggregateMatch(pipeline: Dict[], tenantKey: string, value: TenantValue): void {
  const match: Dict = { $match: { [tenantKey]: value } };
  const first = pipeline[0];
  if (first && typeof first === "object") {
    const geoNear = first.$geoNear as Dict | undefined;
    if (geoNear) {
      geoNear.query = { ...((geoNear.query as Dict) ?? {}), [tenantKey]: value };
      return;
    }
    if (FIRST_STAGE_ONLY.includes(Object.keys(first)[0])) {
      pipeline.splice(1, 0, match);
      return;
    }
  }
  pipeline.unshift(match);
}

const PURE_FILTER_HOOKS = [
  "find", "findOne", "findOneAndUpdate", "findOneAndDelete", "findOneAndReplace",
  "countDocuments", "updateMany", "deleteMany", "distinct", "exists",
];
const DUAL_FILTER_HOOKS = ["updateOne", "deleteOne", "replaceOne"];
const PURE_UPDATE_HOOKS = ["updateMany", "findOneAndUpdate"];
const PURE_REPLACE_HOOKS = ["findOneAndReplace"];
const QUERY_ONLY = { query: true, document: false };

export function tenantScopePlugin(schema: Schema, opts: MongooseTenantOptions = {}): void {
  const tenantKey = opts.tenantKey ?? "tenantId";
  const allow = opts.allowUnscoped ?? false;
  const addField = opts.addField ?? true;
  const idType = opts.idType ?? "objectId";

  if (addField && !schema.path(tenantKey)) {
    schema.add({
      [tenantKey]: {
        type: idType === "string" ? String : Schema.Types.ObjectId,
        index: true,
        ...(opts.ref && idType === "objectId" ? { ref: opts.ref } : {}),
      },
    });
  }

  const scoped = (): TenantValue | null => {
    const tenantId = resolveTenantScope(allow);
    return tenantId === null ? null : castTenantId(tenantId, idType);
  };

  const pre = (name: string, fn: (...args: any[]) => unknown, options?: object): void => {
    if (options) (schema.pre as any)(name, options, fn);
    else (schema.pre as any)(name, fn);
  };

  const filterHandler = function (this: { where(cond: Dict): unknown }): void {
    const value = scoped();
    if (value !== null && typeof this.where === "function") this.where({ [tenantKey]: value });
  };
  for (const op of PURE_FILTER_HOOKS) pre(op, filterHandler);
  for (const op of DUAL_FILTER_HOOKS) pre(op, filterHandler, QUERY_ONLY);

  const updateHandler = function (this: { getUpdate(): unknown; setUpdate(u: unknown): unknown }): void {
    const value = scoped();
    if (value === null) return;
    this.setUpdate(sanitizeUpdate(this.getUpdate(), tenantKey, value));
  };
  for (const op of PURE_UPDATE_HOOKS) pre(op, updateHandler);
  pre("updateOne", updateHandler, QUERY_ONLY);

  const replaceHandler = function (this: { getUpdate(): unknown; setUpdate(u: unknown): unknown }): void {
    const value = scoped();
    if (value === null) return;
    const replacement = this.getUpdate();
    if (replacement && typeof replacement === "object") {
      (replacement as Dict)[tenantKey] = value;
      this.setUpdate(replacement);
    }
  };
  for (const op of PURE_REPLACE_HOOKS) pre(op, replaceHandler);
  pre("replaceOne", replaceHandler, QUERY_ONLY);

  pre("aggregate", function (this: { pipeline(): Dict[] }): void {
    const value = scoped();
    if (value !== null) injectAggregateMatch(this.pipeline(), tenantKey, value);
  });

  schema.pre("save", function (this: Dict): void {
    const value = scoped();
    if (value !== null) forceStamp(this, tenantKey, value);
  });

  pre("insertMany", function (next: (err?: Error | null) => void, docs: Dict[]): void {
    try {
      const value = scoped();
      if (value !== null) for (const doc of docs) forceStamp(doc, tenantKey, value);
      next();
    } catch (err) {
      next(err as Error);
    }
  });

  pre("bulkWrite", function (next: (err?: Error | null) => void, ops: BulkOp[]): void {
    try {
      const value = scoped();
      if (value !== null) {
        const scopedOps = scopeBulkOps(ops, tenantKey, value);
        for (let i = 0; i < ops.length; i++) ops[i] = scopedOps[i];
      }
      next();
    } catch (err) {
      next(err as Error);
    }
  });
}
