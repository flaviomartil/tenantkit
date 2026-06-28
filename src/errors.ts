export class MissingTenantContextError extends Error {
  constructor(
    message = "tenantkit: no tenant context, wrap the operation in runWithTenant() or allow it explicitly"
  ) {
    super(message);
    this.name = "MissingTenantContextError";
  }
}

export class InvalidTenantIdError extends Error {
  constructor(
    message = "tenantkit: invalid tenant id, expected a string or non-plain object with a custom toString()"
  ) {
    super(message);
    this.name = "InvalidTenantIdError";
  }
}
