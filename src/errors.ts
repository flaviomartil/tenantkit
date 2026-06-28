export class MissingTenantContextError extends Error {
  constructor(
    message = "tenantkit: no tenant context, wrap the operation in runWithTenant() or allow it explicitly"
  ) {
    super(message);
    this.name = "MissingTenantContextError";
  }
}
