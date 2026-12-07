import { randomUUID } from "node:crypto";
import type { Db } from "../../shared/db.js";
import { NotFoundError, PermissionDeniedError, ValidationError } from "../../shared/errors.js";
import type { AuthService } from "../m01-auth/service.js";
import type { Actor, TimelineService } from "../m03-timeline/index.js";
import type { UserRepository } from "../m02-users/repository.js";
import { ConflictError } from "../m02-users/service.js";

export const SERVICE_STATUSES = ["operational", "degraded", "outage"] as const;
export type ServiceStatus = (typeof SERVICE_STATUSES)[number];

export interface Service {
  id: string;
  name: string;
  description: string;
  owningTeam: string;
  status: ServiceStatus;
  statusChangedAt: string;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface StatusChange {
  id: string;
  serviceId: string;
  fromStatus: ServiceStatus;
  toStatus: ServiceStatus;
  reason: string;
  actorId: string | null;
  incidentId: string | null;
  changedAt: string;
}

/** Port to M05. Defaults describe a world without incidents. */
export interface IncidentPort {
  /** Commander of an unresolved incident, or null if the incident is unknown or resolved. */
  activeCommanderId(incidentId: string): string | null;
  /** Is the service linked to an unresolved incident? (blocks archiving) */
  serviceHasActiveIncident(serviceId: string): boolean;
  /** Is the service linked to this incident? */
  isServiceLinked(incidentId: string, serviceId: string): boolean;
}
const NO_INCIDENTS: IncidentPort = {
  activeCommanderId: () => null,
  serviceHasActiveIncident: () => false,
  isServiceLinked: () => false,
};

interface SRow {
  id: string;
  name: string;
  description: string;
  owning_team: string;
  status: ServiceStatus;
  status_changed_at: string;
  archived: number;
  created_at: string;
  updated_at: string;
}
interface CRow {
  id: string;
  service_id: string;
  from_status: ServiceStatus;
  to_status: ServiceStatus;
  reason: string;
  actor_id: string | null;
  incident_id: string | null;
  changed_at: string;
}
const toService = (r: SRow): Service => ({
  id: r.id,
  name: r.name,
  description: r.description,
  owningTeam: r.owning_team,
  status: r.status,
  statusChangedAt: r.status_changed_at,
  archived: r.archived === 1,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});
const toChange = (r: CRow): StatusChange => ({
  id: r.id,
  serviceId: r.service_id,
  fromStatus: r.from_status,
  toStatus: r.to_status,
  reason: r.reason,
  actorId: r.actor_id,
  incidentId: r.incident_id,
  changedAt: r.changed_at,
});

export interface ServiceInput {
  name?: string;
  description?: string;
  owningTeam?: string;
}
export interface BulkResult {
  serviceId: string;
  changed: boolean;
  change: StatusChange | null;
}

export class ServiceCatalog {
  constructor(
    private readonly db: Db,
    private readonly auth: AuthService,
    private readonly timeline: TimelineService,
    private readonly users: UserRepository,
    private readonly incidents: IncidentPort = NO_INCIDENTS,
  ) {}

  private actor(userId: string): Actor {
    return { kind: "user", userId, name: this.users.findById(userId)?.name ?? null };
  }
  private audit(type: string, userId: string, payload: Record<string, unknown>): void {
    this.timeline.appendEvent({ type, actor: this.actor(userId), payload });
  }

  // ---- validation ----------------------------------------------------------

  private str(v: unknown, field: string, min: number, max: number): string {
    const s = typeof v === "string" ? v.trim() : "";
    if (s.length < min || s.length > max) {
      throw new ValidationError(
        min === 0 ? `${field} must be at most ${max} characters` : `${field} must be ${min} to ${max} characters`,
      );
    }
    return s;
  }
  private checkNameFree(name: string, exceptId?: string): void {
    const dup = this.db.raw
      .prepare("SELECT id FROM services WHERE name_key = ? AND archived = 0")
      .get(name.toLowerCase()) as { id: string } | undefined;
    if (dup && dup.id !== exceptId) throw new ValidationError("A service with this name already exists");
  }
  private row(id: string): Service {
    const r = this.db.raw.prepare("SELECT * FROM services WHERE id = ?").get(id) as SRow | undefined;
    if (!r) throw new NotFoundError("Service");
    return toService(r);
  }

  // ---- catalog (Admin) -----------------------------------------------------

  createService(actorId: string, input: ServiceInput): Service {
    this.auth.assert(actorId, "service.manage");
    const name = this.str(input.name, "Name", 1, 100);
    const team = this.str(input.owningTeam, "Owning team", 1, 100);
    const description = this.str(input.description ?? "", "Description", 0, 1000);
    this.checkNameFree(name);
    const now = new Date().toISOString();
    const id = randomUUID();
    return this.db.tx(() => {
      this.db.raw
        .prepare(
          `INSERT INTO services (id,name,name_key,description,owning_team,status,status_changed_at,archived,created_at,updated_at)
           VALUES (?,?,?,?,?, 'operational', ?, 0, ?, ?)`,
        )
        .run(id, name, name.toLowerCase(), description, team, now, now, now);
      this.audit("service.created", actorId, { service_id: id, name, owning_team: team });
      return this.row(id);
    });
  }

  updateService(actorId: string, id: string, patch: ServiceInput): Service {
    this.auth.assert(actorId, "service.manage");
    const cur = this.row(id);
    const next = {
      name: patch.name === undefined ? cur.name : this.str(patch.name, "Name", 1, 100),
      owningTeam: patch.owningTeam === undefined ? cur.owningTeam : this.str(patch.owningTeam, "Owning team", 1, 100),
      description:
        patch.description === undefined ? cur.description : this.str(patch.description, "Description", 0, 1000),
    };
    if (!cur.archived) this.checkNameFree(next.name, id);
    const fields = (["name", "owningTeam", "description"] as const).filter((k) => next[k] !== cur[k]);
    if (!fields.length) return cur;
    return this.db.tx(() => {
      this.db.raw
        .prepare("UPDATE services SET name=?, name_key=?, owning_team=?, description=?, updated_at=? WHERE id=?")
        .run(next.name, next.name.toLowerCase(), next.owningTeam, next.description, new Date().toISOString(), id);
      this.audit("service.updated", actorId, { service_id: id, fields });
      return this.row(id);
    });
  }

  archiveService(actorId: string, id: string): Service {
    this.auth.assert(actorId, "service.manage");
    const cur = this.row(id);
    if (cur.archived) return cur;
    if (this.incidents.serviceHasActiveIncident(id)) {
      throw new ConflictError("Service is linked to an active incident and cannot be archived");
    }
    return this.db.tx(() => {
      this.db.raw.prepare("UPDATE services SET archived=1, updated_at=? WHERE id=?").run(new Date().toISOString(), id);
      this.audit("service.archived", actorId, { service_id: id, name: cur.name });
      return this.row(id);
    });
  }

  unarchiveService(actorId: string, id: string): Service {
    this.auth.assert(actorId, "service.manage");
    const cur = this.row(id);
    if (!cur.archived) return cur;
    this.checkNameFree(cur.name, id);
    return this.db.tx(() => {
      this.db.raw.prepare("UPDATE services SET archived=0, updated_at=? WHERE id=?").run(new Date().toISOString(), id);
      this.audit("service.unarchived", actorId, { service_id: id, name: cur.name });
      return this.row(id);
    });
  }

  // ---- reads (any authenticated user) ----------------------------------------

  listServices(actorId: string, q: { includeArchived?: boolean; status?: ServiceStatus } = {}): Service[] {
    this.auth.assert(actorId, "service.view");
    if (q.status !== undefined && !SERVICE_STATUSES.includes(q.status)) throw new ValidationError("Unknown status");
    const where: string[] = [];
    const args: string[] = [];
    if (!q.includeArchived) where.push("archived = 0");
    if (q.status) (where.push("status = ?"), args.push(q.status));
    const sql = `SELECT * FROM services ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY name_key`;
    return (this.db.raw.prepare(sql).all(...args) as unknown as SRow[]).map(toService);
  }

  /** Archived services still resolve by id, so past incidents keep displaying them. */
  getService(actorId: string, id: string): { service: Service; history: StatusChange[] } {
    this.auth.assert(actorId, "service.view");
    return { service: this.row(id), history: this.history(id, { limit: 10, offset: 0 }).items };
  }

  getStatusHistory(
    actorId: string,
    serviceId: string,
    q: { from?: string; to?: string; limit?: number; offset?: number } = {},
  ): { items: StatusChange[]; total: number } {
    this.auth.assert(actorId, "service.view");
    this.row(serviceId);
    return this.history(serviceId, q);
  }

  private history(serviceId: string, q: { from?: string; to?: string; limit?: number; offset?: number }) {
    const where = ["service_id = ?"];
    const args: (string | number)[] = [serviceId];
    for (const [k, op] of [["from", ">="], ["to", "<="]] as const) {
      const v = q[k];
      if (v === undefined) continue;
      if (Number.isNaN(Date.parse(v))) throw new ValidationError(`'${k}' is not a valid date`);
      where.push(`changed_at ${op} ?`);
      args.push(new Date(v).toISOString());
    }
    const w = where.join(" AND ");
    const limit = Math.min(Math.max(q.limit ?? 50, 1), 200);
    const offset = Math.max(q.offset ?? 0, 0);
    const total = (
      this.db.raw.prepare(`SELECT COUNT(*) n FROM service_status_changes WHERE ${w}`).get(...args) as { n: number }
    ).n;
    const rows = this.db.raw
      .prepare(`SELECT * FROM service_status_changes WHERE ${w} ORDER BY changed_at DESC, seq DESC LIMIT ? OFFSET ?`)
      .all(...args, limit, offset) as unknown as CRow[];
    return { items: rows.map(toChange), total };
  }

  // ---- status ------------------------------------------------------------

  /** Admin always; otherwise the commander of the active incident the service is linked to. */
  private assertMaySet(actorId: string, serviceId: string, incidentId?: string | null): "admin" | "incident" {
    const d = this.auth.authorize(actorId, "service.status.set");
    if (d.allowed) return "admin";
    if (!d.allowed && d.reason === "UNAUTHENTICATED") this.auth.assert(actorId, "service.view");
    if (
      incidentId &&
      this.incidents.activeCommanderId(incidentId) === actorId &&
      this.incidents.isServiceLinked(incidentId, serviceId)
    ) {
      return "incident";
    }
    throw new PermissionDeniedError("service.status.set", d.allowed ? undefined : d.reason);
  }

  private applyChange(
    actor: Actor,
    serviceId: string,
    to: ServiceStatus,
    reason: string,
    incidentId: string | null,
    via: string,
  ): StatusChange | null {
    const cur = this.row(serviceId);
    if (cur.archived) throw new ValidationError("Archived services cannot have their status set");
    if (cur.status === to) return null; // no-op: nothing written or emitted
    const now = new Date().toISOString();
    const id = randomUUID();
    this.db.raw
      .prepare("UPDATE services SET status=?, status_changed_at=?, updated_at=? WHERE id=?")
      .run(to, now, now, serviceId);
    this.db.raw
      .prepare(
        `INSERT INTO service_status_changes (id,service_id,from_status,to_status,reason,actor_id,incident_id,changed_at,seq)
         VALUES (?,?,?,?,?,?,?,?, (SELECT COALESCE(MAX(seq),0)+1 FROM service_status_changes))`,
      )
      .run(id, serviceId, cur.status, to, reason, actor.userId, incidentId, now);
    this.timeline.appendEvent({
      type: "service.status_changed",
      incidentId,
      actor,
      payload: { service_id: serviceId, service_name: cur.name, from_status: cur.status, to_status: to, reason, via },
      sourceRef: { entity: "service", id: serviceId },
    });
    return toChange(this.db.raw.prepare("SELECT * FROM service_status_changes WHERE id = ?").get(id) as unknown as CRow);
  }

  private cleanStatus(s: unknown): ServiceStatus {
    if (!SERVICE_STATUSES.includes(s as ServiceStatus)) {
      throw new ValidationError("Status must be operational, degraded or outage");
    }
    return s as ServiceStatus;
  }
  private cleanReason(r: unknown): string {
    return this.str(r, "Reason", 1, 500);
  }

  setServiceStatus(
    actorId: string,
    serviceId: string,
    toStatus: ServiceStatus,
    reason: string,
    incidentId?: string | null,
  ): { service: Service; change: StatusChange | null } {
    const via = this.assertMaySet(actorId, serviceId, incidentId);
    const to = this.cleanStatus(toStatus);
    const why = this.cleanReason(reason);
    const change = this.db.tx(() => this.applyChange(this.actor(actorId), serviceId, to, why, incidentId ?? null, via));
    return { service: this.row(serviceId), change };
  }

  /** Internal (M05 on declare and resolve). Atomic: any invalid item rolls back the whole batch. */
  bulkSetServiceStatus(
    actor: Actor,
    changes: Array<{ serviceId: string; toStatus: ServiceStatus }>,
    reason: string,
    incidentId: string,
  ): BulkResult[] {
    const why = this.cleanReason(reason);
    const items = changes.map((c) => ({ serviceId: c.serviceId, to: this.cleanStatus(c.toStatus) }));
    return this.db.tx(() =>
      items.map((c) => {
        const change = this.applyChange(actor, c.serviceId, c.to, why, incidentId, "incident");
        return { serviceId: c.serviceId, changed: change !== null, change };
      }),
    );
  }
}
