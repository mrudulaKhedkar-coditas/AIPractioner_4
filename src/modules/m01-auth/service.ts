import { createHash, randomBytes } from "node:crypto";
import type { Db } from "../../shared/db.js";
import { AppError, PermissionDeniedError, UnauthenticatedError, ValidationError } from "../../shared/errors.js";
import type { TimelineService, Actor } from "../m03-timeline/index.js";
import type { Role, User, UserRepository } from "../m02-users/repository.js";
import {
  PERMISSION_KEYS,
  decide,
  isPermissionKey,
  type AuthContext,
  type Decision,
  type PermissionKey,
} from "./permissions.js";
import { hashPassword, verifyPassword } from "./password.js";

export interface AuthOptions {
  maxFailures: number;
  lockMinutes: number;
  sessionHours: number;
  minPasswordLength: number;
  now: () => Date;
}

const DEFAULTS: AuthOptions = {
  maxFailures: 5,
  lockMinutes: 15,
  sessionHours: 12,
  minPasswordLength: 8,
  now: () => new Date(),
};

export interface UserSummary {
  id: string;
  name: string;
  email: string;
  role: Role;
}

const summary = (u: User): UserSummary => ({ id: u.id, name: u.name, email: u.email, role: u.role });
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const SYSTEM: Actor = { kind: "system", userId: null };

/** One identical error for every login failure (no user enumeration). */
export class InvalidCredentialsError extends AppError {
  constructor() {
    super("invalid_credentials", "Invalid email or password", 401);
  }
}

interface CredRow {
  user_id: string;
  password_hash: string;
  failed_attempts: number;
  locked_until: string | null;
}

export class AuthService {
  private readonly opts: AuthOptions;
  /** Used to equalise timing when the account does not exist. */
  private dummyHash: Promise<string>;

  constructor(
    private readonly db: Db,
    private readonly users: UserRepository,
    private readonly timeline: TimelineService,
    opts: Partial<AuthOptions> = {},
  ) {
    this.opts = { ...DEFAULTS, ...opts };
    this.dummyHash = hashPassword("dummy-password-for-timing");
  }

  private iso(offsetMs = 0): string {
    return new Date(this.opts.now().getTime() + offsetMs).toISOString();
  }

  validatePassword(pw: unknown): asserts pw is string {
    if (typeof pw !== "string" || pw.length < this.opts.minPasswordLength) {
      throw new ValidationError(`Password must be at least ${this.opts.minPasswordLength} characters`);
    }
  }

  // ---- credentials -------------------------------------------------------

  /** Internal: used by M02 create_user and the seed. Replaces any existing credential. */
  async setInitialPassword(userId: string, password: string): Promise<void> {
    this.validatePassword(password);
    const hash = await hashPassword(password);
    this.db.raw
      .prepare(
        `INSERT INTO credentials (user_id, password_hash, failed_attempts, locked_until, password_changed_at)
         VALUES (?, ?, 0, NULL, ?)
         ON CONFLICT(user_id) DO UPDATE SET password_hash = excluded.password_hash,
           failed_attempts = 0, locked_until = NULL, password_changed_at = excluded.password_changed_at`,
      )
      .run(userId, hash, this.iso());
  }

  // ---- login / logout ----------------------------------------------------

  async login(email: string, password: string): Promise<{ token: string; user: UserSummary; expiresAt: string }> {
    const user = typeof email === "string" ? this.users.findByEmail(email) : null;
    const cred = user
      ? (this.db.raw.prepare("SELECT * FROM credentials WHERE user_id = ?").get(user.id) as CredRow | undefined)
      : undefined;

    if (!user || !cred || !user.isActive) {
      await verifyPassword(String(password), await this.dummyHash);
      this.recordFailure(email, user?.id ?? null, user && !user.isActive ? "inactive" : "unknown_or_no_credential");
      throw new InvalidCredentialsError();
    }

    if (cred.locked_until && cred.locked_until > this.iso()) {
      // Do not even check the password while locked; reply like any other failure.
      this.recordFailure(email, user.id, "locked");
      throw new InvalidCredentialsError();
    }

    const ok = await verifyPassword(String(password), cred.password_hash);
    if (!ok) {
      const attempts = cred.failed_attempts + 1;
      const locking = attempts >= this.opts.maxFailures;
      this.db.tx(() => {
        this.db.raw
          .prepare("UPDATE credentials SET failed_attempts = ?, locked_until = ? WHERE user_id = ?")
          .run(locking ? 0 : attempts, locking ? this.iso(this.opts.lockMinutes * 60_000) : null, user.id);
        this.recordFailure(email, user.id, "bad_password");
        if (locking) {
          this.timeline.appendEvent({
            type: "auth.account_locked",
            actor: SYSTEM,
            payload: { user_id: user.id, locked_minutes: this.opts.lockMinutes },
          });
        }
      });
      throw new InvalidCredentialsError();
    }

    this.db.raw
      .prepare("UPDATE credentials SET failed_attempts = 0, locked_until = NULL WHERE user_id = ?")
      .run(user.id);
    const token = randomBytes(32).toString("base64url");
    const expiresAt = this.iso(this.opts.sessionHours * 3_600_000);
    this.db.raw
      .prepare("INSERT INTO sessions (id_hash, user_id, created_at, expires_at, last_seen_at) VALUES (?,?,?,?,?)")
      .run(sha256(token), user.id, this.iso(), expiresAt, this.iso());
    return { token, user: summary(user), expiresAt };
  }

  private recordFailure(email: unknown, userId: string | null, why: string): void {
    this.timeline.appendEvent({
      type: "auth.login_failed",
      actor: SYSTEM,
      // Never include the password. The attempted email is kept for audit.
      payload: { email: String(email).slice(0, 254), user_id: userId, why },
    });
  }

  logout(token: string): void {
    this.db.raw
      .prepare("UPDATE sessions SET revoked_at = ? WHERE id_hash = ? AND revoked_at IS NULL")
      .run(this.iso(), sha256(token));
  }

  // ---- sessions ----------------------------------------------------------

  /** Returns the current user for a valid session, else null. Slides the expiry window. */
  authenticate(token: string | null | undefined): User | null {
    if (!token) return null;
    const row = this.db.raw
      .prepare("SELECT user_id FROM sessions WHERE id_hash = ? AND revoked_at IS NULL AND expires_at > ?")
      .get(sha256(token), this.iso()) as { user_id: string } | undefined;
    if (!row) return null;
    const user = this.users.findById(row.user_id);
    if (!user || !user.isActive) return null;
    this.db.raw
      .prepare("UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE id_hash = ?")
      .run(this.iso(), this.iso(this.opts.sessionHours * 3_600_000), sha256(token));
    return user;
  }

  getCurrentUser(token: string): UserSummary {
    const u = this.authenticate(token);
    if (!u) throw new UnauthenticatedError();
    return summary(u);
  }

  /** For the real-time gateway handshake (M10). */
  validateSessionForSocket(token: string): UserSummary | null {
    const u = this.authenticate(token);
    return u ? summary(u) : null;
  }

  revokeSessionsFor(userId: string, exceptToken?: string): void {
    const except = exceptToken ? sha256(exceptToken) : "";
    this.db.raw
      .prepare("UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL AND id_hash != ?")
      .run(this.iso(), userId, except);
  }

  // ---- password changes --------------------------------------------------

  async changePassword(token: string, current: string, next: string): Promise<void> {
    const user = this.authenticate(token);
    if (!user) throw new UnauthenticatedError();
    this.validatePassword(next);
    const cred = this.db.raw.prepare("SELECT * FROM credentials WHERE user_id = ?").get(user.id) as
      | CredRow
      | undefined;
    if (!cred || !(await verifyPassword(String(current), cred.password_hash))) {
      throw new ValidationError("Current password is incorrect");
    }
    await this.setInitialPassword(user.id, next);
    this.revokeSessionsFor(user.id, token);
  }

  /** Admin reset. Revokes every session of the target user. */
  async setPassword(adminUserId: string, targetUserId: string, password: string): Promise<void> {
    this.assert(adminUserId, "user.manage");
    if (!this.users.findById(targetUserId)) throw new ValidationError("Unknown user");
    await this.setInitialPassword(targetUserId, password);
    this.revokeSessionsFor(targetUserId);
  }

  // ---- authorization -----------------------------------------------------

  private ctxResolver: ((incidentId: string, userId: string) => AuthContext | null) | null = null;

  /** M05 supplies the authoritative incident context (commander, participant). */
  setContextResolver(fn: (incidentId: string, userId: string) => AuthContext | null): void {
    this.ctxResolver = fn;
  }

  /** Role is re-read on every call, so role changes apply on the next request. */
  authorize(userId: string | null | undefined, key: string, ctx: AuthContext = {}): Decision {
    if (!userId) return { allowed: false, reason: "UNAUTHENTICATED" };
    const user = this.users.findById(userId);
    if (!user || !user.isActive) return { allowed: false, reason: "UNAUTHENTICATED" };
    if (!isPermissionKey(key)) throw new Error(`Unknown permission key: ${key}`);
    if (ctx.incidentId && this.ctxResolver) {
      // For a real incident, server-derived facts replace anything the caller supplied.
      const derived = this.ctxResolver(ctx.incidentId, user.id);
      if (derived) ctx = { ...ctx, ...derived };
    }
    return decide(user.id, user.role, key, ctx);
  }

  /** Throwing form of `authorize`, for use inside operations. */
  assert(userId: string | null | undefined, key: string, ctx: AuthContext = {}): void {
    const d = this.authorize(userId, key, ctx);
    if (d.allowed) return;
    if (d.reason === "UNAUTHENTICATED") throw new UnauthenticatedError();
    throw new PermissionDeniedError(key, d.reason);
  }

  listPermissionsFor(userId: string, ctx: AuthContext = {}): PermissionKey[] {
    return PERMISSION_KEYS.filter((k) => this.authorize(userId, k, ctx).allowed);
  }

  /** Adapter for M03's injected `Authorize` port. */
  timelineAuthorize() {
    return (actor: Actor, key: string, ctx?: { incidentId?: string }) => {
      if (actor.kind === "system") return;
      this.assert(actor.userId, key, ctx);
    };
  }
}
