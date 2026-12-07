import type { Db } from "../../shared/db.js";
import { AppError, NotFoundError, PermissionDeniedError, ValidationError } from "../../shared/errors.js";
import type { AuthService } from "../m01-auth/service.js";
import type { TimelineService, Actor } from "../m03-timeline/index.js";
import type { Role, User, UserRepository } from "./repository.js";

export const ROLES: readonly Role[] = ["admin", "responder", "viewer"];

/** Event types a user can toggle email for (FR-19 / FR-20). */
export const PREFERENCE_EVENT_TYPES = [
  "incident.declared",
  "incident.state_changed",
  "incident.severity_changed",
  "action.assigned",
  "message.mentioned",
  "incident.resolved",
  "status_update.posted",
] as const;
export type PreferenceEventType = (typeof PREFERENCE_EVENT_TYPES)[number];

export interface Preference {
  eventType: PreferenceEventType;
  emailEnabled: boolean;
  isDefault: boolean;
}

/** Defaults (spec section 4, assumption): all on, except status updates are on for Viewers only. */
export function defaultEmailEnabled(role: Role, eventType: PreferenceEventType): boolean {
  if (eventType === "status_update.posted") return role === "viewer";
  return true;
}

/** Port to M05: is this user commander of an unresolved incident? Default: never. */
export type ActiveCommanderCheck = (userId: string) => boolean;

export class ConflictError extends AppError {
  constructor(message: string) {
    super("conflict", message, 409);
  }
}

export function isValidTimeZone(tz: unknown): tz is string {
  if (typeof tz !== "string" || !tz) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface ListUsersQuery {
  role?: Role;
  isActive?: boolean;
  q?: string;
  limit?: number;
  offset?: number;
}

export class UserService {
  constructor(
    private readonly db: Db,
    private readonly users: UserRepository,
    private readonly auth: AuthService,
    private readonly timeline: TimelineService,
    private readonly isActiveCommander: ActiveCommanderCheck = () => false,
  ) {}

  private actorOf(userId: string): Actor {
    const u = this.users.findById(userId);
    return { kind: "user", userId, name: u?.name ?? null };
  }

  private audit(type: string, actorId: string, payload: Record<string, unknown>): void {
    this.timeline.appendEvent({ type, actor: this.actorOf(actorId), payload });
  }

  // ---- validation helpers ------------------------------------------------

  private cleanName(name: unknown): string {
    const n = typeof name === "string" ? name.trim() : "";
    if (n.length < 1 || n.length > 100) throw new ValidationError("Name must be 1 to 100 characters");
    return n;
  }

  private cleanEmail(email: unknown, exceptId?: string): string {
    const e = typeof email === "string" ? email.trim().toLowerCase() : "";
    if (!EMAIL_RE.test(e) || e.length > 254) throw new ValidationError("Email is not valid");
    const existing = this.users.findByEmail(e);
    if (existing && existing.id !== exceptId) throw new ValidationError("Email is already in use");
    return e;
  }

  private cleanRole(role: unknown): Role {
    if (!ROLES.includes(role as Role)) throw new ValidationError("Role must be admin, responder or viewer");
    return role as Role;
  }

  private cleanTimeZone(tz: unknown): string {
    if (!isValidTimeZone(tz)) throw new ValidationError("Time zone must be a valid IANA zone");
    return tz;
  }

  private require(id: string): User {
    const u = this.users.findById(id);
    if (!u) throw new NotFoundError("User");
    return u;
  }

  private assertNotLastAdmin(target: User): void {
    if (target.role === "admin" && target.isActive && this.users.countActiveAdmins() <= 1) {
      throw new ConflictError("At least one active Admin is required");
    }
  }

  // ---- lifecycle (Admin) -------------------------------------------------

  async createUser(
    actorId: string,
    input: { name: string; email: string; role: Role; initialPassword: string; timeZone?: string },
  ): Promise<User> {
    this.auth.assert(actorId, "user.manage");
    const name = this.cleanName(input.name);
    const email = this.cleanEmail(input.email);
    const role = this.cleanRole(input.role);
    const timeZone = input.timeZone === undefined ? "UTC" : this.cleanTimeZone(input.timeZone);
    this.auth.validatePassword(input.initialPassword);

    const user = this.db.tx(() => {
      const u = this.users.insert({ name, email, role, timeZone });
      this.audit("user.created", actorId, { user_id: u.id, email: u.email, role: u.role });
      return u;
    });
    await this.auth.setInitialPassword(user.id, input.initialPassword);
    return user;
  }

  updateUser(
    actorId: string,
    userId: string,
    patch: { name?: string; email?: string; role?: Role; timeZone?: string },
  ): User {
    const target = this.require(userId);
    const isAdmin = this.auth.authorize(actorId, "user.manage").allowed;
    if (!isAdmin) {
      // Self-service: own name and time zone only.
      this.auth.assert(actorId, "user.preferences.edit_own", { ownerId: userId });
      if (actorId !== userId) throw new PermissionDeniedError("user.manage", "FORBIDDEN_ROLE");
      if (patch.email !== undefined || patch.role !== undefined) {
        throw new PermissionDeniedError("user.manage", "FORBIDDEN_ROLE");
      }
    }

    const next: { name?: string; email?: string; role?: Role; timeZone?: string } = {};
    if (patch.name !== undefined) next.name = this.cleanName(patch.name);
    if (patch.timeZone !== undefined) next.timeZone = this.cleanTimeZone(patch.timeZone);
    if (patch.email !== undefined) next.email = this.cleanEmail(patch.email, userId);
    let roleChange: { from: Role; to: Role } | null = null;
    if (patch.role !== undefined) {
      const role = this.cleanRole(patch.role);
      if (role !== target.role) {
        if (actorId === userId) throw new ValidationError("You cannot change your own role");
        if (target.role === "admin") this.assertNotLastAdmin(target);
        if (role === "viewer" && this.isActiveCommander(userId)) {
          throw new ConflictError("User is commander of an open incident; hand over first");
        }
        next.role = role;
        roleChange = { from: target.role, to: role };
      }
    }
    if (Object.keys(next).length === 0) return target;

    return this.db.tx(() => {
      const updated = this.users.update(userId, next);
      const changed = Object.keys(next).filter((k) => k !== "role");
      if (changed.length) this.audit("user.updated", actorId, { user_id: userId, fields: changed });
      // Role is re-read per request (M01), so no session revocation is needed.
      if (roleChange) {
        this.audit("user.role_changed", actorId, { user_id: userId, from_role: roleChange.from, to_role: roleChange.to });
      }
      return updated;
    });
  }

  deactivateUser(actorId: string, userId: string): User {
    this.auth.assert(actorId, "user.manage");
    const target = this.require(userId);
    if (actorId === userId) throw new ValidationError("You cannot deactivate yourself");
    if (!target.isActive) return target;
    this.assertNotLastAdmin(target);
    if (this.isActiveCommander(userId)) {
      throw new ConflictError("User is commander of an open incident; hand over first");
    }
    return this.db.tx(() => {
      const u = this.users.setActive(userId, false);
      this.auth.revokeSessionsFor(userId);
      this.audit("user.deactivated", actorId, { user_id: userId });
      return u;
    });
  }

  reactivateUser(actorId: string, userId: string): User {
    this.auth.assert(actorId, "user.manage");
    const target = this.require(userId);
    if (target.isActive) return target;
    return this.db.tx(() => {
      const u = this.users.setActive(userId, true);
      this.audit("user.reactivated", actorId, { user_id: userId });
      return u;
    });
  }

  // ---- directory (any authenticated user) --------------------------------

  /** Resolves deactivated users too, so authorship stays displayable. */
  getUser(actorId: string, userId: string): User {
    this.auth.assert(actorId, "service.view"); // any authenticated role
    return this.require(userId);
  }

  listUsers(actorId: string, q: ListUsersQuery = {}): { items: User[]; total: number } {
    this.auth.assert(actorId, "service.view");
    return this.users.list({
      role: q.role,
      isActive: q.isActive ?? true,
      q: q.q?.trim() || undefined,
      limit: Math.min(Math.max(q.limit ?? 50, 1), 200),
      offset: Math.max(q.offset ?? 0, 0),
    });
  }

  // ---- notification preferences ------------------------------------------

  private assertCanTouchPrefs(actorId: string, targetId: string): void {
    if (actorId === targetId) {
      this.auth.assert(actorId, "user.preferences.edit_own", { ownerId: targetId });
    } else {
      this.auth.assert(actorId, "user.manage");
    }
  }

  private storedPrefs(userId: string): Map<string, boolean> {
    const rows = this.db.raw
      .prepare("SELECT event_type, email_enabled FROM notification_preferences WHERE user_id = ?")
      .all(userId) as unknown as Array<{ event_type: string; email_enabled: number }>;
    return new Map(rows.map((r) => [r.event_type, r.email_enabled === 1]));
  }

  getPreferences(actorId: string, userId: string): Preference[] {
    this.assertCanTouchPrefs(actorId, userId);
    return this.preferencesOf(this.require(userId));
  }

  private preferencesOf(user: User): Preference[] {
    const stored = this.storedPrefs(user.id);
    return PREFERENCE_EVENT_TYPES.map((eventType) => {
      const v = stored.get(eventType);
      return {
        eventType,
        emailEnabled: v ?? defaultEmailEnabled(user.role, eventType),
        isDefault: v === undefined,
      };
    });
  }

  setPreferences(actorId: string, userId: string, prefs: Record<string, boolean>): Preference[] {
    this.assertCanTouchPrefs(actorId, userId);
    const user = this.require(userId);
    const entries = Object.entries(prefs ?? {});
    for (const [k, v] of entries) {
      if (!(PREFERENCE_EVENT_TYPES as readonly string[]).includes(k)) {
        throw new ValidationError(`Unknown event type: ${k}`);
      }
      if (typeof v !== "boolean") throw new ValidationError(`Preference for ${k} must be true or false`);
    }
    if (entries.length === 0) return this.preferencesOf(user);
    const now = new Date().toISOString();
    this.db.tx(() => {
      const stmt = this.db.raw.prepare(
        `INSERT INTO notification_preferences (user_id, event_type, email_enabled, updated_at) VALUES (?,?,?,?)
         ON CONFLICT(user_id, event_type) DO UPDATE SET email_enabled = excluded.email_enabled, updated_at = excluded.updated_at`,
      );
      for (const [k, v] of entries) stmt.run(userId, k, v ? 1 : 0, now);
      this.audit("user.preferences_updated", actorId, { user_id: userId, changes: Object.fromEntries(entries) });
    });
    return this.preferencesOf(user);
  }

  /** Internal, for M11: which of these (active) users want email for this event type. */
  resolveRecipientsPrefs(userIds: string[], eventType: string): string[] {
    if (!(PREFERENCE_EVENT_TYPES as readonly string[]).includes(eventType)) {
      throw new ValidationError(`Unknown event type: ${eventType}`);
    }
    const et = eventType as PreferenceEventType;
    const out: string[] = [];
    for (const id of new Set(userIds)) {
      const u = this.users.findById(id);
      if (!u || !u.isActive) continue;
      const v = this.storedPrefs(id).get(et);
      if (v ?? defaultEmailEnabled(u.role, et)) out.push(id);
    }
    return out;
  }
}
