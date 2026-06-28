# tenantkit

Multi-tenancy for Node, framework-agnostic. A tenant context based on `AsyncLocalStorage` plus automatic, fail-closed query scoping. Single-database, row-level isolation.

The concept is borrowed from Tenancy for Laravel, rebuilt from scratch for Node and TypeScript. The core has zero dependencies. The Mongoose adapter is optional and loaded from a separate entrypoint.

## Why

In a single-database SaaS, every tenant shares the same collections. Isolation usually relies on remembering to add `{ ownerId }` to each query. Forget one and you leak another tenant's data.

tenantkit makes the scope implicit and fail-closed: set the tenant once per request, and every scoped query filters automatically. A query that runs with no tenant context throws instead of returning everyone's rows.

## Install

```bash
bun add tenantkit
# or: npm install tenantkit
```

Mongoose is an optional peer dependency, only needed for the adapter.

## Quick start (Mongoose)

1. Set the tenant per request.

```ts
import { tenantMiddleware } from "tenantkit";

app.use(tenantMiddleware((req) => req.user?.ownerId));
```

2. Register the plugin on the models you want scoped.

```ts
import { tenantScopePlugin } from "tenantkit/mongoose";

caseSchema.plugin(tenantScopePlugin, { tenantKey: "ownerId", ref: "User" });
```

3. Query normally. The filter is applied for you.

```ts
await Case.find();            // scoped to the current tenant
await Case.create({ ... });   // stamped with the current tenant
```

## Escape hatches

System work that runs outside a request (cron jobs, webhooks, seeds, migrations) has no tenant. Two options:

```ts
import { runWithTenant, runWithoutTenant } from "tenantkit";

// run a job as a specific tenant
runWithTenant(ownerId, () => processTenant(ownerId));

// run an admin task across all tenants, scoping disabled
runWithoutTenant(() => Case.find());
```

Or allow a specific model to run unscoped when there is no context:

```ts
logSchema.plugin(tenantScopePlugin, { allowUnscoped: true });
```

## API

Core (no dependencies):

- `runWithTenant(tenantId, fn)` runs `fn` with the tenant in context.
- `runWithoutTenant(fn)` runs `fn` with scoping disabled.
- `getTenantId()` returns the current tenant id or `undefined`.
- `requireTenantId()` returns it or throws `MissingTenantContextError`.
- `hasTenantContext()` / `isUnscoped()` inspect the current scope.
- `tenantMiddleware(resolve)` wraps the rest of a request in a tenant context.

Mongoose adapter (`tenantkit/mongoose`):

- `tenantScopePlugin(schema, options)` scopes queries and stamps writes.
- `resolveTenantScope(allowUnscoped?)` the scoping decision, exposed for custom hooks.

Options: `tenantKey` (default `tenantId`), `allowUnscoped` (default `false`), `addField` (default `true`), `ref`.

## Scoped operations

Auto-scoped: `find`, `findOne`, `findOneAndUpdate`, `findOneAndDelete`, `findOneAndReplace`, `countDocuments`, `updateOne`, `updateMany`, `deleteOne`, `deleteMany`, `replaceOne`, `distinct`, `aggregate`, plus stamping on `save` and `insertMany`.

Not auto-scoped, pass the tenant filter yourself: `bulkWrite` (each operation has its own filter) and `estimatedDocumentCount` (takes no filter). Keep manual filters on these as defense in depth.

## License

MIT
