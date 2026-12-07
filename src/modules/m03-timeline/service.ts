import { randomBytes } from "node:crypto";
import type { Db } from "../../shared/db.js";
import type { EventBus } from "../../shared/event-bus.js";
import { NotFoundError, ValidationError } from "../../shared/errors.js";
import { AUDIT_EVENTS, BLOCKED_AFTER_RESOLVE, TIMELINE_EVENTS, allowsNullIncident } from "./catalog.js";

export interface Actor {
  kind: "user" | "system";
  userId: string | null;
  name?: string | null;
}

export interface TimelineEvent {
  id: string;
  incidentId: string | null;
  type: string;
  actor: { kind: "user" | "system"; userId: string | null; name: string | null };
  occurredAt: string;
  sequence: number;
  payload: Record<string, unknown>;
  sourceRef: { entity: string; id: string } | null;
  idempotencyKey: string | null;
}

export interface AppendInput {
  type: string;
  incidentId?: string | null;
  actor: Actor;
  payload: Record<string, unknown>;
  sourceRef?: { entity: string; id: string } | null;
  idempotencyKey?: string | null;
  /** Privileged: seed (M17) only. Overrides the server-assigned timestamp. */
  backfillAt?: string;
}

export interface TimelineQuery {
  types?: string[];
  from?: string;
  to?: string;
  afterSequence?: number;
  limit?: number;
}

/** Port to M05. Until it exists, the default accepts any incident id. */
export interface IncidentLookup {
  exists(incidentId: string): boolean;
  isResolved(incidentId: string): boolean;
}

/** Port to M01. Must throw PermissionDeniedError when not allowed. */
export type Authorize = (actor: Actor, key: string, ctx?: { incidentId?: string }) => void;

const NOTE_MAX = 2000;
const DEFAULT_LIMIT = 200;
const MAX_LIMIT = 1000;

interface Row {
  id: string;
  incident_id: string | null;
  type: string;
  actor_kind: "user" | "system";
  actor_user_id: string | null;
  actor_name_snapshot: string | null;
  occurred_at: string;
  sequence: number;
  payload: string;
  source_ref_entity: string | null;
  source_ref_id: string | null;
  idempotency_key: string | null;
}

function toEvent(r: Row): TimelineEvent {
  return {
    id: r.id,
    incidentId: r.incident_id,
    type: r.type,
    actor: { kind: r.actor_kind, userId: r.actor_user_id, name: r.actor_name_snapshot },
    occurredAt: r.occurred_at,
    sequence: r.sequence,
    payload: JSON.parse(r.payload),
    sourceRef: r.source_ref_entity ? { entity: r.source_ref_entity, id: r.source_ref_id! } : null,
    idempotencyKey: r.idempotency_key,
  };
}

function newId(): string {
  // Time-sortable: 9 base36 chars of epoch ms + 12 hex random chars.
  return Date.now().toString(36).padStart(9, "0") + randomBytes(6).toString("hex");
}

export class TimelineService {
  constructor(
    private readonly db: Db,
    private readonly bus: EventBus,
    private readonly incidents: IncidentLookup = { exists: () => true, isResolved: () => false },
    private readonly authorize: Authorize = () => {},
  ) {}

  /**
   * Internal-only. Call inside the owning module's transaction so the state
   * change and its event commit together. The domain event is published only
   * after the outermost transaction commits.
   */
  appendEvent(input: AppendInput): TimelineEvent {
    const incidentId = input.incidentId ?? null;
    this.validate(input, incidentId);

    return this.db.tx(() => {
      const scope = incidentId ?? "";

      if (input.idempotencyKey) {
        const dup = this.db.raw
          .prepare("SELECT * FROM timeline_events WHERE scope = ? AND type = ? AND idempotency_key = ?")
          .get(scope, input.type, input.idempotencyKey) as Row | undefined;
        if (dup) return toEvent(dup);
      }

      const seqRow = this.db.raw
        .prepare("SELECT COALESCE(MAX(sequence), 0) + 1 AS next FROM timeline_events WHERE scope = ?")
        .get(scope) as { next: number };

      const occurredAt = input.backfillAt ?? new Date().toISOString();
      if (input.backfillAt && Number.isNaN(Date.parse(input.backfillAt))) {
        throw new ValidationError("backfillAt is not a valid timestamp");
      }
      const id = newId();
      this.db.raw
        .prepare(
          `INSERT INTO timeline_events
           (id, incident_id, scope, type, actor_kind, actor_user_id, actor_name_snapshot,
            occurred_at, sequence, payload, source_ref_entity, source_ref_id, idempotency_key)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        )
        .run(
          id,
          incidentId,
          scope,
          input.type,
          input.actor.kind,
          input.actor.userId,
          input.actor.name ?? null,
          new Date(occurredAt).toISOString(),
          seqRow.next,
          JSON.stringify(input.payload),
          input.sourceRef?.entity ?? null,
          input.sourceRef?.id ?? null,
          input.idempotencyKey ?? null,
        );

      const stored = this.getEvent(id)!;
      this.db.afterCommit(() => {
        void this.bus.publish(stored.type, stored, {
          actorId: stored.actor.userId,
          incidentId: stored.incidentId,
        });
      });
      return stored;
    });
  }

  getEvent(id: string): TimelineEvent | null {
    const r = this.db.raw.prepare("SELECT * FROM timeline_events WHERE id = ?").get(id) as Row | undefined;
    return r ? toEvent(r) : null;
  }

  /** Requires `timeline.view` (all authenticated roles). */
  getTimeline(
    actor: Actor,
    incidentId: string,
    q: TimelineQuery = {},
  ): { events: TimelineEvent[]; nextAfterSequence: number | null } {
    this.authorize(actor, "timeline.view", { incidentId });
    if (!this.incidents.exists(incidentId)) throw new NotFoundError("Incident");
    const limit = Math.min(Math.max(q.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);
    const rows = this.query(incidentId, q, limit + 1);
    const more = rows.length > limit;
    const events = rows.slice(0, limit);
    return {
      events,
      nextAfterSequence: more ? events[events.length - 1]!.sequence : null,
    };
  }

  /** Complete ordered events, no paging. Internal (M08) or `timeline.view`. */
  exportTimeline(actor: Actor | "internal", incidentId: string): TimelineEvent[] {
    if (actor !== "internal") this.authorize(actor, "timeline.view", { incidentId });
    if (!this.incidents.exists(incidentId)) throw new NotFoundError("Incident");
    return this.query(incidentId, {}, -1);
  }

  /** Application-level audit events (incident_id = null). Admin only (`audit.view`). */
  getAuditEvents(actor: Actor, q: Omit<TimelineQuery, "types"> & { types?: string[] } = {}): TimelineEvent[] {
    this.authorize(actor, "audit.view");
    return this.query(null, q, Math.min(q.limit ?? DEFAULT_LIMIT, MAX_LIMIT));
  }

  /** Requires `timeline.add_note`. Viewers are denied by M01. */
  addNote(actor: Actor, incidentId: string, text: string): TimelineEvent {
    this.authorize(actor, "timeline.add_note", { incidentId });
    const trimmed = typeof text === "string" ? text.trim() : "";
    if (trimmed.length < 1 || trimmed.length > NOTE_MAX) {
      throw new ValidationError(`Note must be 1 to ${NOTE_MAX} characters`);
    }
    return this.appendEvent({
      type: "timeline.note_added",
      incidentId,
      actor,
      payload: { text: trimmed },
    });
  }

  private validate(input: AppendInput, incidentId: string | null): void {
    const isAudit = AUDIT_EVENTS.includes(input.type);
    const required = TIMELINE_EVENTS[input.type];
    if (!isAudit && !required) throw new ValidationError(`Unknown event type: ${input.type}`);
    if (required) {
      const missing = required.filter((k) => !(k in input.payload));
      if (missing.length) throw new ValidationError(`Missing payload keys: ${missing.join(", ")}`);
    }
    if (input.actor.kind === "user" && !input.actor.userId && !isAudit) {
      throw new ValidationError("User actor requires userId");
    }
    if (isAudit && incidentId !== null) throw new ValidationError("Audit events must have no incident");
    if (incidentId === null && !allowsNullIncident(input.type)) {
      throw new ValidationError(`${input.type} requires an incident`);
    }
    if (incidentId !== null) {
      if (!this.incidents.exists(incidentId)) throw new NotFoundError("Incident");
      if (BLOCKED_AFTER_RESOLVE.includes(input.type) && this.incidents.isResolved(incidentId)) {
        throw new ValidationError(`${input.type} is not allowed after the incident is resolved`);
      }
    }
  }

  /** limit < 0 means unlimited. */
  private query(incidentId: string | null, q: TimelineQuery, limit: number): TimelineEvent[] {
    const where: string[] = [incidentId === null ? "incident_id IS NULL" : "incident_id = ?"];
    const args: (string | number)[] = incidentId === null ? [] : [incidentId];
    if (q.types?.length) {
      where.push(`type IN (${q.types.map(() => "?").join(",")})`);
      args.push(...q.types);
    }
    if (q.from) {
      where.push("occurred_at >= ?");
      args.push(new Date(q.from).toISOString());
    }
    if (q.to) {
      where.push("occurred_at <= ?");
      args.push(new Date(q.to).toISOString());
    }
    if (q.afterSequence !== undefined) {
      where.push("sequence > ?");
      args.push(q.afterSequence);
    }
    const sql =
      `SELECT * FROM timeline_events WHERE ${where.join(" AND ")} ORDER BY occurred_at ASC, sequence ASC` +
      (limit >= 0 ? ` LIMIT ${Math.floor(limit)}` : "");
    return (this.db.raw.prepare(sql).all(...args) as unknown as Row[]).map(toEvent);
  }
}
