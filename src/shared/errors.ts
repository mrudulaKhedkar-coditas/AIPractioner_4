/** Common error shapes shared by all modules. */
export class AppError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status = 400,
    public readonly details?: unknown,
  ) {
    super(message);
  }
}

export class ValidationError extends AppError {
  constructor(message: string, details?: unknown) {
    super("validation_failed", message, 422, details);
  }
}

export class UnauthenticatedError extends AppError {
  constructor() {
    super("unauthenticated", "Authentication required", 401);
  }
}

/** Permission-denied shape: `permission` is the M01 matrix key that was missing. */
export class PermissionDeniedError extends AppError {
  constructor(
    public readonly permission: string,
    public readonly reason?: string,
  ) {
    super("permission_denied", `Missing permission: ${permission}`, 403, { permission, reason });
  }
}

export class NotFoundError extends AppError {
  constructor(what: string) {
    super("not_found", `${what} not found`, 404);
  }
}
