import mongoose, { Schema, type Query, type Aggregate, type CallbackError } from "mongoose";
import { getTenantId, isUnscoped } from "../context.js";
import { MissingTenantContextError } from "../errors.js";

export interface MongooseTenantOptions {
  tenantKey?: string;
  allowUnscoped?: boolean;
  addField?: boolean;
  ref?: string;
  idType?: "objectId" | "string";
}

type Dict = Record<string, unknown>;
type FilterHook =
  | "find"
  | "findOne"
  | "findOneAndUpdate"
  | "findOneAndDelete"
  | "findOneAndReplace"
  | "countDocuments"
  | "updateMany"
  | "deleteMany"
  | "replaceOne"
  | "distinct";
type UpdateHook = "findOneAndUpdate" | "updateMany";
type ReplaceHook = "findOneAndReplace" | "replaceOne";

const FILTER_HOOKS: Array<FilterHook> = [
  "find",
  "findOne",
  "findOneAndUpdate",
  "findOneAndDelete",
  "findOneAndReplace",
  "countDocuments",
  "updateMany",
  "deleteMany",
  "replaceOne",
  "distinct",
];
const UPDATE_HOOKS: Array<UpdateHook> = ["findOneAndUpdate", "updateMany"];
const REPLACE_HOOKS: Array<ReplaceHook> = ["findOneAndReplace", "replaceOne"];
const FIRST_STAGE_ONLY = new Set([
  "$search",
  "$searchMeta",
  "$vectorSearch",
  "$collStats",
  "$indexStats",
  "$documents",
]);

function isRecord(value: unknown): value is Dict {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function mergeTenantFilter(filter: unknown, tenantKey: string, value: unknown): Dict {
  const next = isRecord(filter) ? { ...filter } : {};
  next[tenantKey] = value;
  return next;
}

function getScopedValue(
  allowUnscoped: boolean,
  idType: "objectId" | "string"
): string | mongoose.Types.ObjectId | null {
  const tenantId = resolveTenantScope(allowUnscoped);
  return tenantId === null ? null : castTenantId(tenantId, idType);
}

function applyTenantFilter(query: Query<unknown, unknown>, tenantKey: string, value: unknown): void {
  if (typeof query.where === "function") {
    query.where({ [tenantKey]: value });
  }
}

export function resolveTenantScope(allowUnscoped = false): string | null {
  if (isUnscoped()) {
    return null;
  }
  const tenantId = getTenantId();
  if (!tenantId) {
    if (allowUnscoped) {
      return null;
    }
    throw new MissingTenantContextError();
  }
  return tenantId;
}

export function castTenantId(
  tenantId: string,
  idType: "objectId" | "string"
): string | mongoose.Types.ObjectId {
  if (idType === "objectId" && /^[0-9a-fA-F]{24}$/.test(tenantId)) {
    return new mongoose.Types.ObjectId(tenantId);
  }
  return tenantId;
}

export function forceStamp(doc: Dict, tenantKey: string, value: unknown): Dict {
  doc[tenantKey] = value;
  return doc;
}

export function sanitizeUpdate(
  update: Dict | null | undefined,
  tenantKey: string,
  value: unknown
): Dict {
  const next = isRecord(update) ? { ...update } : {};
  const set = isRecord(next.$set) ? { ...next.$set } : {};

  set[tenantKey] = value;
  next.$set = set;

  delete next[tenantKey];

  if (isRecord(next.$unset)) {
    const unset = { ...next.$unset };
    delete unset[tenantKey];
    if (Object.keys(unset).length === 0) {
      delete next.$unset;
    } else {
      next.$unset = unset;
    }
  }

  if (isRecord(next.$rename)) {
    const rename = { ...next.$rename };
    delete rename[tenantKey];
    for (const key of Object.keys(rename)) {
      if (rename[key] === tenantKey) {
        delete rename[key];
      }
    }
    if (Object.keys(rename).length === 0) {
      delete next.$rename;
    } else {
      next.$rename = rename;
    }
  }

  return next;
}

export function scopeBulkOps(
  ops: Array<Dict>,
  tenantKey: string,
  value: unknown
): Array<Dict> {
  return ops.map((op) => {
    const nextOp: Dict = { ...op };

    if (isRecord(nextOp.insertOne)) {
      const insertOne = { ...nextOp.insertOne };
      const document = isRecord(insertOne.document) ? { ...insertOne.document } : {};
      insertOne.document = forceStamp(document, tenantKey, value);
      nextOp.insertOne = insertOne;
      return nextOp;
    }

    if (isRecord(nextOp.updateOne)) {
      const updateOne = { ...nextOp.updateOne };
      updateOne.filter = mergeTenantFilter(updateOne.filter, tenantKey, value);
      nextOp.updateOne = updateOne;
      return nextOp;
    }

    if (isRecord(nextOp.updateMany)) {
      const updateMany = { ...nextOp.updateMany };
      updateMany.filter = mergeTenantFilter(updateMany.filter, tenantKey, value);
      nextOp.updateMany = updateMany;
      return nextOp;
    }

    if (isRecord(nextOp.deleteOne)) {
      const deleteOne = { ...nextOp.deleteOne };
      deleteOne.filter = mergeTenantFilter(deleteOne.filter, tenantKey, value);
      nextOp.deleteOne = deleteOne;
      return nextOp;
    }

    if (isRecord(nextOp.deleteMany)) {
      const deleteMany = { ...nextOp.deleteMany };
      deleteMany.filter = mergeTenantFilter(deleteMany.filter, tenantKey, value);
      nextOp.deleteMany = deleteMany;
      return nextOp;
    }

    if (isRecord(nextOp.replaceOne)) {
      const replaceOne = { ...nextOp.replaceOne };
      replaceOne.filter = mergeTenantFilter(replaceOne.filter, tenantKey, value);
      const replacement = isRecord(replaceOne.replacement) ? { ...replaceOne.replacement } : {};
      replaceOne.replacement = forceStamp(replacement, tenantKey, value);
      nextOp.replaceOne = replaceOne;
      return nextOp;
    }

    return nextOp;
  });
}

export function injectAggregateMatch(
  pipeline: Array<Dict>,
  tenantKey: string,
  value: unknown
): void {
  const match: Dict = { $match: { [tenantKey]: value } };
  const first = pipeline[0];

  if (!isRecord(first)) {
    pipeline.unshift(match);
    return;
  }

  if (Object.prototype.hasOwnProperty.call(first, "$geoNear")) {
    const geoNear = isRecord(first.$geoNear) ? { ...first.$geoNear } : {};
    const query = isRecord(geoNear.query) ? { ...geoNear.query } : {};
    query[tenantKey] = value;
    geoNear.query = query;
    first.$geoNear = geoNear;
    return;
  }

  for (const key of FIRST_STAGE_ONLY) {
    if (Object.prototype.hasOwnProperty.call(first, key)) {
      pipeline.splice(1, 0, match);
      return;
    }
  }

  pipeline.unshift(match);
}

export function tenantScopePlugin(schema: Schema, opts: MongooseTenantOptions = {}): void {
  const tenantKey = opts.tenantKey ?? "tenantId";
  const allowUnscoped = opts.allowUnscoped ?? false;
  const addField = opts.addField ?? true;
  const ref = opts.ref;
  const idType = opts.idType ?? "objectId";

  if (addField && !schema.path(tenantKey)) {
    schema.add({
      [tenantKey]: {
        type: idType === "objectId" ? Schema.Types.ObjectId : String,
        index: true,
        ...(ref ? { ref } : {}),
      },
    });
  }

  for (const hook of FILTER_HOOKS) {
    schema.pre(hook, function (this: Query<unknown, unknown>) {
      const value = getScopedValue(allowUnscoped, idType);
      if (value === null) {
        return;
      }
      applyTenantFilter(this, tenantKey, value);
    });
  }

  for (const hook of UPDATE_HOOKS) {
    schema.pre(hook, function (this: Query<unknown, unknown>) {
      const value = getScopedValue(allowUnscoped, idType);
      if (value === null) {
        return;
      }
      this.setUpdate(
        sanitizeUpdate(
          this.getUpdate() as Record<string, unknown> | null | undefined,
          tenantKey,
          value
        )
      );
    });
  }

  for (const hook of REPLACE_HOOKS) {
    schema.pre(hook, function (this: Query<unknown, unknown>) {
      const value = getScopedValue(allowUnscoped, idType);
      if (value === null) {
        return;
      }
      const replacement = this.getUpdate();
      if (isRecord(replacement)) {
        forceStamp(replacement, tenantKey, value);
        this.setUpdate(replacement);
      }
    });
  }

  schema.pre(
    "updateOne",
    { query: true, document: false },
    function (this: Query<unknown, unknown>) {
      const value = getScopedValue(allowUnscoped, idType);
      if (value === null) {
        return;
      }
      applyTenantFilter(this, tenantKey, value);
      this.setUpdate(
        sanitizeUpdate(
          this.getUpdate() as Record<string, unknown> | null | undefined,
          tenantKey,
          value
        )
      );
    }
  );

  schema.pre(
    "deleteOne",
    { query: true, document: false },
    function (this: Query<unknown, unknown>) {
      const value = getScopedValue(allowUnscoped, idType);
      if (value === null) {
        return;
      }
      applyTenantFilter(this, tenantKey, value);
    }
  );

  schema.pre("aggregate", function (this: Aggregate<unknown[]>) {
    const value = getScopedValue(allowUnscoped, idType);
    if (value === null) {
      return;
    }
    injectAggregateMatch(
      this.pipeline() as unknown as Array<Record<string, unknown>>,
      tenantKey,
      value
    );
  });

  schema.pre("validate", function (this: Record<string, unknown>) {
    const value = getScopedValue(allowUnscoped, idType);
    if (value === null) {
      return;
    }
    forceStamp(this, tenantKey, value);
  });

  schema.pre("save", function (this: Record<string, unknown>) {
    const value = getScopedValue(allowUnscoped, idType);
    if (value === null) {
      return;
    }
    forceStamp(this, tenantKey, value);
  });

  schema.pre("insertMany", function (
    next: (err?: CallbackError) => void,
    docs: Array<Record<string, unknown>>
  ) {
    try {
      const value = getScopedValue(allowUnscoped, idType);
      if (value !== null) {
        for (const doc of docs) {
          forceStamp(doc, tenantKey, value);
        }
      }
      next();
    } catch (error) {
      next(error as CallbackError);
    }
  });

  schema.pre("bulkWrite", function (
    next: (err?: CallbackError) => void,
    ops: Array<Record<string, unknown>>
  ) {
    try {
      const value = getScopedValue(allowUnscoped, idType);
      if (value !== null) {
        ops.splice(0, ops.length, ...scopeBulkOps(ops, tenantKey, value));
      }
      next();
    } catch (error) {
      next(error as CallbackError);
    }
  });
}
