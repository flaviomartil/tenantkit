import { runWithTenant } from "./context.js";
import { MissingTenantContextError } from "./errors.js";

type NextFunction = (err?: unknown) => void;

export type TenantResolver<Req> = (
  req: Req
) => string | undefined | null | Promise<string | undefined | null>;

export interface TenantMiddlewareOptions<Req = any> {
  required?: boolean;
  onMissing?: (req: Req, res: unknown, next: NextFunction) => void;
}

export function tenantMiddleware<Req = any>(
  resolve: TenantResolver<Req>,
  options?: TenantMiddlewareOptions<Req>
) {
  return async (req: Req, res: unknown, next: NextFunction): Promise<void> => {
    try {
      const tenantId = await resolve(req);
      if (tenantId) {
        runWithTenant(tenantId, () => next());
        return;
      }
      const required = options?.required ?? true;
      if (required) {
        if (options?.onMissing) {
          options.onMissing(req, res, next);
        } else {
          next(new MissingTenantContextError());
        }
        return;
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}
