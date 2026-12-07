import type { Db } from "../../shared/db.js";
import type { IncidentLookup } from "../m03-timeline/index.js";
import type { IncidentPort } from "../m04-services/index.js";

export const SEVERITIES = ["SEV1", "SEV2", "SEV3"] as const;
export type Severity = (typeof SEVERITIES)[number];
export const STATES = ["investigating", "identified", "monitoring", "resolved"] as const;
export type IncidentState = (typeof STATES)[number];
export type ParticipantRole = "commander" | "responder" | "observer";

export interface Incident {
  id: string;
  ref: string;
  title: string;
  description: string;
  severity: Severity;
  state: IncidentState;
  commanderId: string;
  declaredBy: string;
  declaredAt: string;
  resolvedAt: string | null;
  resolvedBy: string | null;
  chatRoomId: string | null;
  chatPending: boolean;
  version: number;
}

interface Row {
  id: string;
  ref_num: number;
  title: string;
  description: string;
  severity: Severity;
  state: IncidentState;
  commander_id: string;
  declared_by: string;
  declared_at: string;
  resolved_at: string | null;
  resolved_by: string | null;
  chat_room_id: string | null;
  chat_pending: number;
  version: number;
}

export const refOf = (n: number) => `INC-${n}`;

const toIncident = (r: Row): Incident => ({
  id: r.id,
  ref: refOf(r.ref_num),
  title: r.title,
  description: r.description,
  severity: r.severity,
  state: r.state,
  commanderId: r.commander_id,
  declaredBy: r.declared_by,
  declaredAt: r.declared_at,
  resolvedAt: r.resolved_at,
  resolvedBy: r.resolved_by,
  chatRoomId: r.chat_room_id,
  chatPending: r.chat_pending === 1,
  version: r.version,
});

/**
 * Read-side access to incidents. Also implements the ports other modules use
 * to reach M05: M03's `IncidentLookup`, M04's `IncidentPort`, and the
 * per-incident authorization context for M01.
 */
export class IncidentRepository implements IncidentLookup, IncidentPort {
  constructor(private readonly db: Db) {}

  get(id: string): Incident | null {
    const r = this.db.raw.prepare("SELECT * FROM incidents WHERE id = ?").get(id) as Row | undefined;
    return r ? toIncident(r) : null;
  }

  // ---- M03 IncidentLookup ------------------------------------------------
  exists(id: string): boolean {
    return this.db.raw.prepare("SELECT 1 FROM incidents WHERE id = ?").get(id) !== undefined;
  }
  isResolved(id: string): boolean {
    const r = this.db.raw.prepare("SELECT state FROM incidents WHERE id = ?").get(id) as { state: string } | undefined;
    return r?.state === "resolved";
  }

  // ---- M04 IncidentPort --------------------------------------------------
  activeCommanderId(incidentId: string): string | null {
    const r = this.db.raw
      .prepare("SELECT commander_id FROM incidents WHERE id = ? AND state != 'resolved'")
      .get(incidentId) as { commander_id: string } | undefined;
    return r?.commander_id ?? null;
  }
  serviceHasActiveIncident(serviceId: string): boolean {
    return (
      this.db.raw
        .prepare(
          `SELECT 1 FROM incident_services s JOIN incidents i ON i.id = s.incident_id
           WHERE s.service_id = ? AND s.unlinked_at IS NULL AND i.state != 'resolved'`,
        )
        .get(serviceId) !== undefined
    );
  }
  isServiceLinked(incidentId: string, serviceId: string): boolean {
    return (
      this.db.raw
        .prepare("SELECT 1 FROM incident_services WHERE incident_id = ? AND service_id = ? AND unlinked_at IS NULL")
        .get(incidentId, serviceId) !== undefined
    );
  }

  // ---- M02 -----------------------------------------------------------------
  isActiveCommander(userId: string): boolean {
    return (
      this.db.raw.prepare("SELECT 1 FROM incidents WHERE commander_id = ? AND state != 'resolved'").get(userId) !==
      undefined
    );
  }

  // ---- M01 context -----------------------------------------------------------
  /** Server-derived context for `authorize`; null when the incident does not exist. */
  authContext(incidentId: string, userId: string) {
    const inc = this.get(incidentId);
    if (!inc) return null;
    return {
      incidentId,
      incidentCommanderId: inc.commanderId,
      isParticipant: this.isParticipant(incidentId, userId),
    };
  }
  isParticipant(incidentId: string, userId: string): boolean {
    return (
      this.db.raw
        .prepare("SELECT 1 FROM incident_participants WHERE incident_id = ? AND user_id = ?")
        .get(incidentId, userId) !== undefined
    );
  }

  /** Refs of other unresolved incidents that currently link this service. */
  otherActiveIncidentRefs(serviceId: string, exceptIncidentId: string): string[] {
    const rows = this.db.raw
      .prepare(
        `SELECT i.ref_num FROM incident_services s JOIN incidents i ON i.id = s.incident_id
         WHERE s.service_id = ? AND s.unlinked_at IS NULL AND i.state != 'resolved' AND i.id != ?
         ORDER BY i.ref_num`,
      )
      .all(serviceId, exceptIncidentId) as Array<{ ref_num: number }>;
    return rows.map((r) => refOf(r.ref_num));
  }
}
