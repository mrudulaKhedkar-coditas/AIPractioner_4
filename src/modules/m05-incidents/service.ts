import { randomUUID } from "node:crypto";
import type { Db } from "../../shared/db.js";
import { NotFoundError, ValidationError } from "../../shared/errors.js";
import type { AuthService } from "../m01-auth/service.js";
import type { UserRepository } from "../m02-users/repository.js";
import { ConflictError } from "../m02-users/service.js";
import type { Actor, TimelineService } from "../m03-timeline/index.js";
import { SERVICE_STATUSES, type ServiceCatalog, type ServiceStatus } from "../m04-services/index.js";
import {
  SEVERITIES,
  STATES,
  refOf,
  type Incident,
  type IncidentRepository,
  type IncidentState,
  type ParticipantRole,
  type Severity,
} from "./repository.js";

/** Port to M09. The stub below stands in until chat exists (P3). */
export interface RoomPort {
  createRoom(incidentId: string, participantIds: string[]): string;
}
export const STUB_ROOMS: RoomPort = { createRoom: (incidentId) => `room-${incidentId}` };

const TRANSITIONS: Record<IncidentState, readonly IncidentState[]> = {
  investigating: ["identified"],
  identified: ["monitoring", "investigating"],
  monitoring: ["investigating", "identified"],
  resolved: [],
};

const RANK: Record<ServiceStatus, number> = { operational: 0, degraded: 1, outage: 2 };

export interface DeclareInput {
  title: string;
  severity: Severity;
  serviceIds: string[];
  /** Optional per-service status overriding the severity default. */
  serviceStatuses?: Record<string, ServiceStatus>;
  description?: string;
}

export interface ServiceLink {
  serviceId: string;
  name: string;
  statusSet: ServiceStatus;
  statusBefore: ServiceStatus;
  currentStatus: ServiceStatus;
  linkedAt: string;
  unlinkedAt: string | null;
  archived: boolean;
}
export interface ParticipantView {
  userId: string;
  name: string;
  role: ParticipantRole;
  addedBy: string;
  joinedAt: string;
}
export interface IncidentDetail {
  incident: Incident;
  services: ServiceLink[];
  participants: ParticipantView[];
}
export interface ResolvePreviewItem {
  serviceId: string;
  name: string;
  currentStatus: ServiceStatus;
  proposedStatus: ServiceStatus;
  otherActiveIncidents: string[];
  defaultAction: "restore" | "leave";
}
export interface Restoration {
  serviceId: string;
  to: ServiceStatus | "leave";
}

interface LinkRow {
  service_id: string;
  status_set: ServiceStatus;
  status_before: ServiceStatus;
  linked_at: string;
  unlinked_at: string | null;
}
interface PartRow {
  user_id: string;
  role_in_incident: ParticipantRole;
  added_by: string;
  joined_at: string;
}

export class IncidentService {
  constructor(
    private readonly db: Db,
    private readonly auth: AuthService,
    private readonly timeline: TimelineService,
    private readonly users: UserRepository,
    private readonly catalog: ServiceCatalog,
    private readonly repo: IncidentRepository,
    private readonly rooms: RoomPort = STUB_ROOMS,
  ) {}

  // ---- helpers -------------------------------------------------------------

  private actor(userId: string): Actor {
    return { kind: "user", userId, name: this.users.findById(userId)?.name ?? null };
  }

  private load(id: string): Incident {
    const inc = this.repo.get(id);
    if (!inc) throw new NotFoundError("Incident");
    return inc;
  }

  private open(id: string): Incident {
    const inc = this.load(id);
    if (inc.state === "resolved") throw new ConflictError("Incident is resolved and can no longer be changed");
    return inc;
  }

  private checkVersion(inc: Incident, expected?: number): void {
    if (expected !== undefined && expected !== inc.version) {
      throw new ConflictError("Incident was changed by someone else; reload and retry");
    }
  }

  private bump(sets: string, ...args: unknown[]): void {
    // `sets` is built only from literals in this file.
    const id = args.pop() as string;
    this.db.raw
      .prepare(`UPDATE incidents SET ${sets ? sets + ", " : ""}version = version + 1 WHERE id = ?`)
      .run(...(args as (string | number | null)[]), id);
  }

  private defaultStatus(severity: Severity): ServiceStatus {
    return severity === "SEV1" ? "outage" : "degraded";
  }

  private addParticipantRow(incidentId: string, userId: string, role: ParticipantRole, addedBy: string): void {
    this.db.raw
      .prepare(
        "INSERT INTO incident_participants (incident_id, user_id, role_in_incident, added_by, joined_at) VALUES (?,?,?,?,?)",
      )
      .run(incidentId, userId, role, addedBy, new Date().toISOString());
    this.timeline.appendEvent({
      type: "participant.added",
      incidentId,
      actor: this.actor(addedBy),
      payload: { user_id: userId, added_by: addedBy, role },
    });
  }

  private requireParticipantCandidate(userId: string) {
    const u = this.users.findById(userId);
    if (!u || !u.isActive) throw new ValidationError("User not found or inactive");
    if (u.role === "viewer") throw new ValidationError("Viewers cannot be incident participants");
    return u;
  }

  // ---- declare -------------------------------------------------------------

  declareIncident(actorId: string, input: DeclareInput): IncidentDetail {
    this.auth.assert(actorId, "incident.declare");
    const title = typeof input.title === "string" ? input.title.trim() : "";
    if (title.length < 1 || title.length > 200) throw new ValidationError("Title must be 1 to 200 characters");
    const description = typeof input.description === "string" ? input.description.trim() : "";
    if (description.length > 5000) throw new ValidationError("Description must be at most 5000 characters");
    if (!SEVERITIES.includes(input.severity)) throw new ValidationError("Severity must be SEV1, SEV2 or SEV3");
    const serviceIds = [...new Set(Array.isArray(input.serviceIds) ? input.serviceIds : [])];
    if (serviceIds.length < 1) throw new ValidationError("At least one affected service is required");

    const plan = serviceIds.map((id) => {
      let svc;
      try {
        svc = this.catalog.getService(actorId, id).service;
      } catch (e) {
        if (e instanceof NotFoundError) throw new ValidationError("Unknown service");
        throw e;
      }
      if (svc.archived) throw new ValidationError(`Service "${svc.name}" is archived`);
      const override = input.serviceStatuses?.[id];
      if (override !== undefined && !SERVICE_STATUSES.includes(override)) {
        throw new ValidationError("Unknown service status");
      }
      // Default only escalates: an already worse status is never downgraded by a declare.
      const dflt = this.defaultStatus(input.severity);
      const want = override ?? (RANK[svc.status] > RANK[dflt] ? svc.status : dflt);
      return { id, before: svc.status, want };
    });

    const id = randomUUID();
    this.db.tx(() => {
      const refNum =
        (this.db.raw.prepare("SELECT COALESCE(MAX(ref_num), 0) + 1 AS n FROM incidents").get() as { n: number }).n;
      const ref = refOf(refNum);
      const now = new Date().toISOString();
      this.db.raw
        .prepare(
          `INSERT INTO incidents (id, ref_num, title, description, severity, state, commander_id, declared_by, declared_at)
           VALUES (?,?,?,?,?, 'investigating', ?, ?, ?)`,
        )
        .run(id, refNum, title, description, input.severity, actorId, actorId, now);
      const link = this.db.raw.prepare(
        "INSERT INTO incident_services (incident_id, service_id, status_set, status_before, linked_at) VALUES (?,?,?,?,?)",
      );
      for (const p of plan) link.run(id, p.id, p.want, p.before, now);

      const actor = this.actor(actorId);
      this.timeline.appendEvent({
        type: "incident.declared",
        incidentId: id,
        actor,
        payload: {
          title,
          severity: input.severity,
          state: "investigating",
          service_ids: serviceIds,
          commander_id: actorId,
          ref,
        },
        sourceRef: { entity: "incident", id },
      });
      this.addParticipantRow(id, actorId, "commander", actorId);

      this.catalog.bulkSetServiceStatus(
        actor,
        plan.map((p) => ({ serviceId: p.id, toStatus: p.want })),
        `Incident ${ref} declared`,
        id,
      );

      // A failed room never fails the declaration; it is flagged for retry (spec section 6).
      try {
        const room = this.rooms.createRoom(id, [actorId]);
        this.db.raw.prepare("UPDATE incidents SET chat_room_id = ? WHERE id = ?").run(room, id);
      } catch {
        this.db.raw.prepare("UPDATE incidents SET chat_pending = 1 WHERE id = ?").run(id);
      }
    });
    return this.detail(id);
  }

  // ---- reads ---------------------------------------------------------------

  getIncident(actorId: string, id: string): IncidentDetail {
    this.auth.assert(actorId, "incident.view");
    return this.detail(id);
  }

  private detail(id: string): IncidentDetail {
    const incident = this.load(id);
    const links = this.db.raw
      .prepare("SELECT * FROM incident_services WHERE incident_id = ? ORDER BY linked_at, service_id")
      .all(id) as unknown as LinkRow[];
    const services = links.map((l) => {
      const row = this.serviceRow(l.service_id);
      return {
        serviceId: l.service_id,
        name: row.name,
        statusSet: l.status_set,
        statusBefore: l.status_before,
        currentStatus: row.status,
        linkedAt: l.linked_at,
        unlinkedAt: l.unlinked_at,
        archived: row.archived,
      };
    });
    const parts = this.db.raw
      .prepare("SELECT * FROM incident_participants WHERE incident_id = ? ORDER BY joined_at, rowid")
      .all(id) as unknown as PartRow[];
    const participants = parts.map((p) => ({
      userId: p.user_id,
      name: this.users.findById(p.user_id)?.name ?? "Unknown",
      role: p.role_in_incident,
      addedBy: p.added_by,
      joinedAt: p.joined_at,
    }));
    return { incident, services, participants };
  }

  private serviceRow(serviceId: string) {
    // Internal read: the catalog's own query, bypassing per-user checks (the caller was already authorized).
    const r = this.db.raw.prepare("SELECT name, status, archived FROM services WHERE id = ?").get(serviceId) as {
      name: string;
      status: ServiceStatus;
      archived: number;
    };
    return { name: r.name, status: r.status, archived: r.archived === 1 };
  }

  // ---- state / severity / commander -----------------------------------------

  changeState(actorId: string, incidentId: string, to: IncidentState, note?: string, expectedVersion?: number): IncidentDetail {
    const inc = this.load(incidentId);
    this.auth.assert(actorId, "incident.state.change", { incidentId });
    this.open(incidentId);
    this.checkVersion(inc, expectedVersion);
    if (!STATES.includes(to)) throw new ValidationError("Unknown state");
    if (to === "resolved") throw new ValidationError("Use resolveIncident to resolve an incident");
    if (to === inc.state) throw new ValidationError("Incident is already in that state");
    if (!TRANSITIONS[inc.state].includes(to)) {
      throw new ValidationError(`Transition ${inc.state} to ${to} is not allowed`);
    }
    this.db.tx(() => {
      this.bump("state = ?", to, incidentId);
      this.timeline.appendEvent({
        type: "incident.state_changed",
        incidentId,
        actor: this.actor(actorId),
        payload: { from_state: inc.state, to_state: to, ...(note?.trim() ? { note: note.trim() } : {}) },
      });
    });
    return this.detail(incidentId);
  }

  changeSeverity(actorId: string, incidentId: string, to: Severity, reason?: string, expectedVersion?: number): IncidentDetail {
    const inc = this.load(incidentId);
    this.auth.assert(actorId, "incident.severity.change", { incidentId });
    this.open(incidentId);
    this.checkVersion(inc, expectedVersion);
    if (!SEVERITIES.includes(to)) throw new ValidationError("Severity must be SEV1, SEV2 or SEV3");
    if (to === inc.severity) throw new ValidationError("Incident already has that severity");
    this.db.tx(() => {
      this.bump("severity = ?", to, incidentId);
      this.timeline.appendEvent({
        type: "incident.severity_changed",
        incidentId,
        actor: this.actor(actorId),
        payload: { from_severity: inc.severity, to_severity: to, ...(reason?.trim() ? { reason: reason.trim() } : {}) },
      });
    });
    return this.detail(incidentId);
  }

  changeCommander(actorId: string, incidentId: string, newCommanderId: string, note?: string, expectedVersion?: number): IncidentDetail {
    const inc = this.load(incidentId);
    this.auth.assert(actorId, "incident.commander.handover", { incidentId });
    this.open(incidentId);
    this.checkVersion(inc, expectedVersion);
    if (newCommanderId === inc.commanderId) throw new ValidationError("User is already the commander");
    this.requireParticipantCandidate(newCommanderId);
    this.db.tx(() => {
      const existing = this.repo.isParticipant(incidentId, newCommanderId);
      if (existing) {
        this.db.raw
          .prepare("UPDATE incident_participants SET role_in_incident = 'commander' WHERE incident_id = ? AND user_id = ?")
          .run(incidentId, newCommanderId);
      } else {
        this.addParticipantRow(incidentId, newCommanderId, "commander", actorId);
      }
      this.db.raw
        .prepare("UPDATE incident_participants SET role_in_incident = 'responder' WHERE incident_id = ? AND user_id = ?")
        .run(incidentId, inc.commanderId);
      this.bump("commander_id = ?", newCommanderId, incidentId);
      this.timeline.appendEvent({
        type: "incident.commander_changed",
        incidentId,
        actor: this.actor(actorId),
        payload: {
          from_user_id: inc.commanderId,
          to_user_id: newCommanderId,
          ...(note?.trim() ? { note: note.trim() } : {}),
        },
      });
    });
    return this.detail(incidentId);
  }

  // ---- participants ----------------------------------------------------------

  addParticipant(actorId: string, incidentId: string, userId: string): IncidentDetail {
    this.load(incidentId);
    this.auth.assert(actorId, "participant.add", { incidentId });
    this.open(incidentId);
    this.requireParticipantCandidate(userId);
    if (!this.repo.isParticipant(incidentId, userId)) {
      this.db.tx(() => {
        this.addParticipantRow(incidentId, userId, "responder", actorId);
        this.bump("", incidentId);
      });
    }
    return this.detail(incidentId);
  }

  joinIncident(actorId: string, incidentId: string): IncidentDetail {
    this.load(incidentId);
    this.auth.assert(actorId, "participant.join_self", { incidentId });
    this.open(incidentId);
    this.requireParticipantCandidate(actorId);
    if (!this.repo.isParticipant(incidentId, actorId)) {
      this.db.tx(() => {
        this.addParticipantRow(incidentId, actorId, "responder", actorId);
        this.bump("", incidentId);
      });
    }
    return this.detail(incidentId);
  }

  removeParticipant(actorId: string, incidentId: string, userId: string): IncidentDetail {
    const inc = this.load(incidentId);
    this.auth.assert(actorId, "participant.add", { incidentId });
    this.open(incidentId);
    if (userId === inc.commanderId) throw new ValidationError("The commander cannot be removed; hand over first");
    if (!this.repo.isParticipant(incidentId, userId)) throw new NotFoundError("Participant");
    this.db.tx(() => {
      this.db.raw.prepare("DELETE FROM incident_participants WHERE incident_id = ? AND user_id = ?").run(incidentId, userId);
      this.bump("", incidentId);
      this.timeline.appendEvent({
        type: "participant.removed",
        incidentId,
        actor: this.actor(actorId),
        payload: { user_id: userId, removed_by: actorId },
      });
    });
    return this.detail(incidentId);
  }

  // ---- affected services -----------------------------------------------------

  addAffectedService(actorId: string, incidentId: string, serviceId: string, status?: ServiceStatus): IncidentDetail {
    const inc = this.load(incidentId);
    this.auth.assert(actorId, "incident.state.change", { incidentId });
    this.open(incidentId);
    let svc;
    try {
      svc = this.catalog.getService(actorId, serviceId).service;
    } catch (e) {
      if (e instanceof NotFoundError) throw new ValidationError("Unknown service");
      throw e;
    }
    if (svc.archived) throw new ValidationError(`Service "${svc.name}" is archived`);
    if (status !== undefined && !SERVICE_STATUSES.includes(status)) throw new ValidationError("Unknown service status");
    if (this.repo.isServiceLinked(incidentId, serviceId)) throw new ConflictError("Service is already linked");
    const dflt = this.defaultStatus(inc.severity);
    const want = status ?? (RANK[svc.status] > RANK[dflt] ? svc.status : dflt);
    this.db.tx(() => {
      const now = new Date().toISOString();
      this.db.raw
        .prepare(
          `INSERT INTO incident_services (incident_id, service_id, status_set, status_before, linked_at)
           VALUES (?,?,?,?,?)
           ON CONFLICT(incident_id, service_id) DO UPDATE SET
             status_set = excluded.status_set, status_before = excluded.status_before,
             linked_at = excluded.linked_at, unlinked_at = NULL`,
        )
        .run(incidentId, serviceId, want, svc.status, now);
      const actor = this.actor(actorId);
      this.timeline.appendEvent({
        type: "incident.service_linked",
        incidentId,
        actor,
        payload: { service_id: serviceId, service_name: svc.name, status_set: want },
      });
      this.catalog.bulkSetServiceStatus(actor, [{ serviceId, toStatus: want }], `Incident ${inc.ref} service linked`, incidentId);
      this.bump("", incidentId);
    });
    return this.detail(incidentId);
  }

  /** Unlinking leaves the service's current status untouched; use M04 to change it. */
  removeAffectedService(actorId: string, incidentId: string, serviceId: string): IncidentDetail {
    this.load(incidentId);
    this.auth.assert(actorId, "incident.state.change", { incidentId });
    this.open(incidentId);
    if (!this.repo.isServiceLinked(incidentId, serviceId)) throw new NotFoundError("Linked service");
    const linked = this.db.raw
      .prepare("SELECT COUNT(*) n FROM incident_services WHERE incident_id = ? AND unlinked_at IS NULL")
      .get(incidentId) as { n: number };
    if (linked.n <= 1) throw new ValidationError("An incident needs at least one affected service");
    this.db.tx(() => {
      this.db.raw
        .prepare("UPDATE incident_services SET unlinked_at = ? WHERE incident_id = ? AND service_id = ?")
        .run(new Date().toISOString(), incidentId, serviceId);
      this.timeline.appendEvent({
        type: "incident.service_unlinked",
        incidentId,
        actor: this.actor(actorId),
        payload: { service_id: serviceId, service_name: this.serviceRow(serviceId).name },
      });
      this.bump("", incidentId);
    });
    return this.detail(incidentId);
  }

  // ---- resolve ---------------------------------------------------------------

  private activeLinks(incidentId: string): LinkRow[] {
    return this.db.raw
      .prepare("SELECT * FROM incident_services WHERE incident_id = ? AND unlinked_at IS NULL ORDER BY linked_at, service_id")
      .all(incidentId) as unknown as LinkRow[];
  }

  previewResolve(actorId: string, incidentId: string): ResolvePreviewItem[] {
    this.load(incidentId);
    this.auth.assert(actorId, "incident.resolve", { incidentId });
    this.open(incidentId);
    return this.activeLinks(incidentId).map((l) => {
      const s = this.serviceRow(l.service_id);
      const others = this.repo.otherActiveIncidentRefs(l.service_id, incidentId);
      return {
        serviceId: l.service_id,
        name: s.name,
        currentStatus: s.status,
        proposedStatus: "operational",
        otherActiveIncidents: others,
        defaultAction: others.length ? "leave" : "restore",
      };
    });
  }

  resolveIncident(
    actorId: string,
    incidentId: string,
    restorations: Restoration[],
    summary?: string,
    expectedVersion?: number,
  ): IncidentDetail {
    const inc = this.load(incidentId);
    this.auth.assert(actorId, "incident.resolve", { incidentId });
    this.open(incidentId);
    this.checkVersion(inc, expectedVersion);

    const links = this.activeLinks(incidentId);
    const decisions = new Map<string, ServiceStatus | "leave">();
    for (const r of Array.isArray(restorations) ? restorations : []) {
      if (!links.some((l) => l.service_id === r.serviceId)) {
        throw new ValidationError("Decision given for a service that is not linked to this incident");
      }
      if (decisions.has(r.serviceId)) throw new ValidationError("Duplicate decision for a service");
      if (r.to !== "leave" && !SERVICE_STATUSES.includes(r.to)) throw new ValidationError("Unknown restore status");
      decisions.set(r.serviceId, r.to);
    }
    const missing = links.filter((l) => !decisions.has(l.service_id));
    if (missing.length) {
      throw new ValidationError("A restore decision is required for every affected service", {
        missing: missing.map((l) => l.service_id),
      });
    }

    const actor = this.actor(actorId);
    this.db.tx(() => {
      const changes = [...decisions].filter(([, to]) => to !== "leave") as Array<[string, ServiceStatus]>;
      if (changes.length) {
        this.catalog.bulkSetServiceStatus(
          actor,
          changes.map(([serviceId, toStatus]) => ({ serviceId, toStatus })),
          `Incident ${inc.ref} resolved`,
          incidentId,
        );
      }
      const resolvedAt = new Date().toISOString();
      const durationSeconds = Math.max(0, Math.round((Date.parse(resolvedAt) - Date.parse(inc.declaredAt)) / 1000));
      // Appended before the state flips: M03 rejects `incident.resolved` on an already resolved incident.
      this.timeline.appendEvent({
        type: "incident.resolved",
        incidentId,
        actor,
        payload: {
          resolved_at: resolvedAt,
          duration_seconds: durationSeconds,
          restorations: [...decisions].map(([service_id, to]) => ({ service_id, to })),
          ...(summary?.trim() ? { summary: summary.trim() } : {}),
        },
        sourceRef: { entity: "incident", id: incidentId },
      });
      this.bump("state = 'resolved', resolved_at = ?, resolved_by = ?", resolvedAt, actorId, incidentId);
    });
    return this.detail(incidentId);
  }
}
