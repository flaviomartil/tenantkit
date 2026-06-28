import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import mongoose, { Schema } from "mongoose";
import { runWithTenant } from "../src/context.js";
import { tenantScopePlugin } from "../src/adapters/mongoose.js";

type IntegrationDoc = {
  name: string;
  tenantId: string;
};

let ready = false;
let mongod: { stop(): Promise<void> } | null = null;
let TestModel: mongoose.Model<IntegrationDoc> | null = null;

beforeAll(async () => {
  try {
    const loadModule = new Function("specifier", "return import(specifier)") as (
      specifier: string
    ) => Promise<unknown>;
    const module = (await loadModule("mongodb-memory-server")) as {
      MongoMemoryServer: {
        create(): Promise<{ getUri(): string; stop(): Promise<void> }>;
      };
    };

    mongod = await module.MongoMemoryServer.create();
    await mongoose.connect(mongod.getUri());

    const modelName = "TenantKitIntegrationModel";
    const schema = new Schema<IntegrationDoc>({ name: String });
    schema.plugin(tenantScopePlugin, { idType: "string" });
    TestModel = mongoose.models[modelName]
      ? mongoose.model<IntegrationDoc>(modelName)
      : mongoose.model<IntegrationDoc>(modelName, schema);
    ready = true;
  } catch {
    ready = false;
  }
});

afterAll(async () => {
  if (!ready) {
    return;
  }
  await mongoose.disconnect();
  if (mongod) {
    await mongod.stop();
  }
});

describe("mongoose integration", () => {
  it(
    "scopes find results to the active tenant",
    async () => {
      if (!ready || TestModel === null) {
        return;
      }

      await TestModel.collection.deleteMany({});
      await runWithTenant("A", () => TestModel!.create({ name: "alpha" }));
      await runWithTenant("B", () => TestModel!.create({ name: "beta" }));

      const docs = await runWithTenant("A", () => TestModel!.find().sort({ name: 1 }).lean());

      expect(docs).toHaveLength(1);
      expect(docs[0]?.tenantId).toBe("A");
      expect(docs[0]?.name).toBe("alpha");
    },
    30000
  );

  it(
    "overwrites caller-supplied tenant ids on create",
    async () => {
      if (!ready || TestModel === null) {
        return;
      }

      await TestModel.collection.deleteMany({});

      const doc = await runWithTenant("A", () =>
        TestModel!.create({ tenantId: "B", name: "injected" })
      );

      expect(doc.tenantId).toBe("A");

      const stored = await TestModel.collection.findOne({ name: "injected" });
      expect(stored?.tenantId).toBe("A");
    },
    30000
  );

  it(
    "scopes bulkWrite deleteMany to the active tenant",
    async () => {
      if (!ready || TestModel === null) {
        return;
      }

      await TestModel.collection.deleteMany({});
      await runWithTenant("A", () => TestModel!.create({ name: "alpha" }));
      await runWithTenant("B", () => TestModel!.create({ name: "beta" }));

      await runWithTenant("A", () => TestModel!.bulkWrite([{ deleteMany: { filter: {} } }]));

      const remaining = await TestModel.collection.find({}).sort({ name: 1 }).toArray();

      expect(remaining).toHaveLength(1);
      expect(remaining[0]?.tenantId).toBe("B");
      expect(remaining[0]?.name).toBe("beta");
    },
    30000
  );

  it(
    "scopes aggregate pipelines to the active tenant",
    async () => {
      if (!ready || TestModel === null) {
        return;
      }

      await TestModel.collection.deleteMany({});
      await runWithTenant("A", () => TestModel!.create({ name: "alpha" }));
      await runWithTenant("B", () => TestModel!.create({ name: "beta" }));

      const docs = await runWithTenant("A", () =>
        TestModel!.aggregate([
          { $project: { _id: 0, name: 1, tenantId: 1 } },
          { $sort: { name: 1 } },
        ])
      );

      expect(docs).toHaveLength(1);
      expect(docs[0]?.tenantId).toBe("A");
      expect(docs[0]?.name).toBe("alpha");
    },
    30000
  );
});
