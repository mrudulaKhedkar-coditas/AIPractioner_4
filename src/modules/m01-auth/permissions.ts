import type { Role } from "../m02-users/repository.js";

/** Y = allowed, N = denied, P = allowed if participant, S = self only. */
export type Cell = "Y" | "N" | "P" | "S";
export type EffectiveRole = "admin" | "ic" | "responder" | "viewer";

/** Columns: [admin, ic, responder, viewer]. Single source of truth for role rules (M01 spec section 6). */
export const PERMISSION_MATRIX = {
  "user.manage": ["Y", "N", "N", "N"],
  "user.preferences.edit_own": ["Y", "Y", "Y", "S"],
  "service.manage": ["Y", "N", "N", "N"],
  "service.view": ["Y", "Y", "Y", "Y"],
  "service.status.set": ["Y", "N", "N", "N"],
  "incident.declare": ["Y", "Y", "Y", "N"],
  "incident.view": ["Y", "Y", "Y", "Y"],
  "incident.state.change": ["Y", "Y", "N", "N"],
  "incident.severity.change": ["Y", "Y", "N", "N"],
  "incident.commander.handover": ["Y", "Y", "N", "N"],
  "incident.resolve": ["Y", "Y", "N", "N"],
  "participant.add": ["Y", "Y", "P", "N"],
  "participant.join_self": ["Y", "Y", "Y", "N"],
  "status_update.post": ["Y", "Y", "P", "N"],
  "status_update.view": ["Y", "Y", "Y", "Y"],
  "chat.read": ["Y", "Y", "P", "N"],
  "chat.post": ["Y", "Y", "P", "N"],
  "chat.pin": ["Y", "Y", "P", "N"],
  "action.create": ["Y", "Y", "N", "N"],
  "action.assign": ["Y", "Y", "N", "N"],
  "action.update_status": ["Y", "Y", "P", "N"],
  "action.view": ["Y", "Y", "Y", "Y"],
  "timeline.view": ["Y", "Y", "Y", "Y"],
  "timeline.add_note": ["Y", "Y", "P", "N"],
  "postmortem.view_draft": ["Y", "Y", "Y", "N"],
  "postmortem.edit": ["Y", "Y", "Y", "N"],
  "postmortem.publish": ["Y", "Y", "N", "N"],
  "postmortem.view_published": ["Y", "Y", "Y", "Y"],
  "postmortem.export": ["Y", "Y", "Y", "Y"], // Viewer: published only, checked by M08
  "notification.view_own": ["Y", "Y", "Y", "Y"],
  "email.outbox.view": ["Y", "N", "N", "N"],
  "audit.view": ["Y", "N", "N", "N"], // application audit log (M03); added for M03 spec rule 10
} as const satisfies Record<string, readonly [Cell, Cell, Cell, Cell]>;

export type PermissionKey = keyof typeof PERMISSION_MATRIX;
export const PERMISSION_KEYS = Object.keys(PERMISSION_MATRIX) as PermissionKey[];

export type DenyReason = "UNAUTHENTICATED" | "FORBIDDEN_ROLE" | "NOT_PARTICIPANT" | "READ_ONLY_ROLE";
export type Decision = { allowed: true } | { allowed: false; reason: DenyReason };

export interface AuthContext {
  incidentId?: string;
  /** Commander of the incident in question (supplied by M05). */
  incidentCommanderId?: string | null;
  /** Whether the actor is a participant of the incident (supplied by M05). */
  isParticipant?: boolean;
  /** Owner of the resource being acted on, for self-only (S) cells. */
  ownerId?: string;
}

const COLUMN: Record<EffectiveRole, 0 | 1 | 2 | 3> = { admin: 0, ic: 1, responder: 2, viewer: 3 };

export function effectiveRole(userId: string, role: Role, ctx: AuthContext): EffectiveRole {
  if (role === "responder" && ctx.incidentCommanderId === userId) return "ic";
  return role;
}

export function isPermissionKey(key: string): key is PermissionKey {
  return key in PERMISSION_MATRIX;
}

/** Pure matrix evaluation for an authenticated, active user. */
export function decide(userId: string, role: Role, key: PermissionKey, ctx: AuthContext = {}): Decision {
  const eff = effectiveRole(userId, role, ctx);
  const cell: Cell = PERMISSION_MATRIX[key][COLUMN[eff]];
  switch (cell) {
    case "Y":
      return { allowed: true };
    case "P":
      return ctx.isParticipant ? { allowed: true } : { allowed: false, reason: "NOT_PARTICIPANT" };
    case "S":
      return ctx.ownerId === userId ? { allowed: true } : { allowed: false, reason: "READ_ONLY_ROLE" };
    case "N":
      return { allowed: false, reason: eff === "viewer" ? "READ_ONLY_ROLE" : "FORBIDDEN_ROLE" };
  }
}
