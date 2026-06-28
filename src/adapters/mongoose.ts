import { Schema } from "mongoose";
import { getTenantId, isUnscoped } from "../context.js";
import { MissingTenantContextError } from "../errors.js";

export interface MongooseTenantOptions {
  tenantKey?: string;
  allowUnscoped?: boolean;
  addField?: boolean;
  ref?: string;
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

const QUERY_HOOKS = [
  "find",
  "findOne",
  "findOneAndUpdate",
  "findOneAndDelete",
  "findOneAndReplace",
  "countDocuments",
  "updateOne",
  "updateMany",
  "deleteOne",
  "deleteMany",
  "replaceOne",
  "distinct",
] as const;

export function tenantScopePlugin(
  schema: Schema,
  opts: MongooseTenantOptions = {}
): void {
  const tenantKey = opts.tenantKey ?? "tenantId";
  const allow = opts.allowUnscoped ?? false;
  const addField = opts.addField ?? true;

  if (addField && !schema.path(tenantKey)) {
    schema.add({
      [tenantKey]: {
        type: Schema.Types.ObjectId,
        index: true,
        ...(opts.ref ? { ref: opts.ref } : {}),
      },
    });
  }

  for (const op of QUERY_HOOKS) {
    schema.pre(op as never, function (this: {
      where(cond: Record<string, unknown>): unknown;
    }) {
      const tenantId = resolveTenantScope(allow);
      if (tenantId) this.where({ [tenantKey]: tenantId });
    });
  }

  schema.pre("aggregate" as never, function (this: { pipeline(): unknown[] }) {
    const tenantId = resolveTenantScope(allow);
    if (tenantId) this.pipeline().unshift({ $match: { [tenantKey]: tenantId } });
  });

  schema.pre("save", function (this: Record<string, unknown>) {
    if (this[tenantKey]) return;
    const tenantId = resolveTenantScope(allow);
    if (tenantId) this[tenantKey] = tenantId;
  });

  schema.pre(
    "insertMany",
    function (
      next: (err?: Error | null) => void,
      docs: Array<Record<string, unknown>>
    ) {
      try {
        const tenantId = resolveTenantScope(allow);
        if (tenantId) {
          for (const doc of docs) {
            if (!doc[tenantKey]) doc[tenantKey] = tenantId;
          }
        }
        next();
      } catch (err) {
        next(err as Error);
      }
    }
  );
}
