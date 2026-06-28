import { runWithTenant } from "./context.js";

type NextFunction = (err?: unknown) => void;

export type TenantResolver<Req> = (req: Req) => string | undefined | null;

export function tenantMiddleware<Req>(resolve: TenantResolver<Req>) {
  return (req: Req, _res: unknown, next: NextFunction): void => {
    const tenantId = resolve(req);
    if (tenantId) {
      runWithTenant(tenantId, () => next());
    } else {
      next();
    }
  };
}
