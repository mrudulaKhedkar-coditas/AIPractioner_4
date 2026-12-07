import { describe, it, expect, beforeEach } from "vitest";
import { Db } from "../src/shared/db.js";
import { EventBus } from "../src/shared/event-bus.js";
import { PermissionDeniedError, ValidationError } from "../src/shared/errors.js";
import { TimelineService, migrateTimeline, type Actor } from "../src/modules/m03-timeline/index.js";

const resp: Actor = { kind: "user", userId: "u-resp", name: "Rita Responder" };
const viewer: Actor = { kind: "user", userId: "u-view", name: "Vic Viewer" };
const admin: Actor = { kind: "user", userId: "u-admin", name: "Ada Admin" };
const roles: Record<string, string> = { "u-resp": "responder", "u-view": "viewer", "u-admin": "admin" };

// Fake M01 until it exists: Viewers cannot add notes; only Admin reads audit.
const authorize = (actor: Actor, key: string) => {
  const role = roles[actor.userId ?? ""];
  if (key === "timeline.add_note" && role === "viewer") throw new PermissionDeniedError(key);
  if (key === "audit.view" && role !== "admin") throw new PermissionDeniedError(key);
};

const declared = {
  title: "DB down",
  severity: "SEV1",
  state: "Investigating",
  service_ids: ["s1"],
  commander_id: "u-resp",
};

let db: Db;
let bus: EventBus;
let resolved: Set<string>;
let svc: TimelineService;

beforeEach(() => {
  db = new Db(":memory:");
  migrateTimeline(db);
  bus = new EventBus();
  resolved = new Set();
  svc = new TimelineService(db, bus, { exists: () => true, isResolved: (id) => resolved.has(id) }, authorize);
});

const declare = (incident = "i1") =>
  svc.appendEvent({ type: "incident.declared", incidentId: incident, actor: resp, payload: declared });

describe("M03 timeline", () => {
  it("AC1: declared is first with actor, UTC time, sequence 1, payload", () => {
    declare();
    const { events } = svc.getTimeline(viewer, "i1");
    expect(events).toHaveLength(1);
    const e = events[0]!;
    expect(e.type).toBe("incident.declared");
    expect(e.sequence).toBe(1);
    expect(e.actor.userId).toBe("u-resp");
    expect(e.occurredAt).toMatch(/Z$/);
    expect(e.payload.title).toBe("DB down");
  });

  it("AC2: update and delete are rejected by the store", () => {
    const e = declare();
    expect(() => db.raw.exec(`UPDATE timeline_events SET type='x' WHERE id='${e.id}'`)).toThrow(/append-only/);
    expect(() => db.raw.exec(`DELETE FROM timeline_events WHERE id='${e.id}'`)).toThrow(/append-only/);
    expect(svc.getEvent(e.id)!.type).toBe("incident.declared");
  });

  it("AC3: same-millisecond events come back in sequence order, consistently", () => {
    declare();
    const t = "2026-01-01T00:00:00.000Z";
    for (let i = 0; i < 5; i++) {
      svc.appendEvent({
        type: "timeline.note_added", incidentId: "i1", actor: resp, payload: { text: `n${i}` }, backfillAt: t,
      });
    }
    const a = svc.getTimeline(viewer, "i1", { from: t, to: t }).events.map((e) => e.payload.text);
    const b = svc.getTimeline(viewer, "i1", { from: t, to: t }).events.map((e) => e.payload.text);
    expect(a).toEqual(["n0", "n1", "n2", "n3", "n4"]);
    expect(b).toEqual(a);
  });

  it("AC4: participant responder adds a note visible to all roles", () => {
    declare();
    const n = svc.addNote(resp, "i1", "  restarted pool  ");
    expect(n.type).toBe("timeline.note_added");
    expect(n.actor.userId).toBe("u-resp");
    expect(n.payload.text).toBe("restarted pool");
    expect(svc.getTimeline(viewer, "i1").events.map((e) => e.type)).toContain("timeline.note_added");
  });

  it("AC5: viewer cannot add a note and nothing is appended", () => {
    declare();
    expect(() => svc.addNote(viewer, "i1", "hi")).toThrow(PermissionDeniedError);
    expect(svc.getTimeline(admin, "i1").events).toHaveLength(1);
  });

  it("AC6: notes of 0 or >2000 chars fail validation", () => {
    declare();
    expect(() => svc.addNote(resp, "i1", "   ")).toThrow(ValidationError);
    expect(() => svc.addNote(resp, "i1", "x".repeat(2001))).toThrow(ValidationError);
    expect(svc.addNote(resp, "i1", "x".repeat(2000))).toBeTruthy();
  });

  it("AC7: a failed append rolls back the owning module's change", () => {
    db.raw.exec("CREATE TABLE actions (id TEXT, status TEXT)");
    db.raw.exec("INSERT INTO actions VALUES ('a1','Open')");
    expect(() =>
      db.tx(() => {
        db.raw.exec("UPDATE actions SET status='Done' WHERE id='a1'");
        svc.appendEvent({ type: "action.status_changed", incidentId: "i1", actor: resp, payload: {} }); // missing keys
      }),
    ).toThrow(ValidationError);
    const row = db.raw.prepare("SELECT status FROM actions WHERE id='a1'").get() as { status: string };
    expect(row.status).toBe("Open");
  });

  it("AC8: same idempotency key yields exactly one event", () => {
    const mk = () =>
      svc.appendEvent({
        type: "postmortem.created", incidentId: "i1", actor: { kind: "system", userId: null },
        payload: { postmortem_id: "p1" }, idempotencyKey: "pm-1",
      });
    const a = mk();
    const b = mk();
    expect(b.id).toBe(a.id);
    expect(svc.exportTimeline("internal", "i1")).toHaveLength(1);
  });

  it("AC9: unknown type is rejected", () => {
    expect(() => svc.appendEvent({ type: "foo.bar", incidentId: "i1", actor: resp, payload: {} })).toThrow(ValidationError);
  });

  it("AC10: type filter and time range return matching events ascending", () => {
    declare();
    svc.appendEvent({ type: "timeline.note_added", incidentId: "i1", actor: resp, payload: { text: "a" }, backfillAt: "2026-01-01T00:00:00.000Z" });
    svc.appendEvent({ type: "timeline.note_added", incidentId: "i1", actor: resp, payload: { text: "b" }, backfillAt: "2026-01-02T00:00:00.000Z" });
    svc.appendEvent({ type: "timeline.note_added", incidentId: "i1", actor: resp, payload: { text: "c" }, backfillAt: "2026-01-03T00:00:00.000Z" });
    const r = svc.getTimeline(viewer, "i1", {
      types: ["timeline.note_added"], from: "2026-01-02T00:00:00.000Z", to: "2026-01-03T00:00:00.000Z",
    });
    expect(r.events.map((e) => e.payload.text)).toEqual(["b", "c"]);
  });

  it("AC11: subscribers get events after commit, never from rollbacks", async () => {
    const seen: string[] = [];
    bus.subscribe("timeline.note_added", (e) => void seen.push((e.payload as { payload: { text: string } }).payload.text));
    declare();
    expect(() =>
      db.tx(() => {
        svc.addNote(resp, "i1", "rolled back");
        throw new Error("fail");
      }),
    ).toThrow("fail");
    db.tx(() => {
      svc.addNote(resp, "i1", "kept");
      expect(seen).toEqual([]); // not yet committed
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(seen).toEqual(["kept"]);
  });

  it("AC12: after resolve, follow-up actions are accepted but severity changes are rejected", () => {
    declare();
    resolved.add("i1");
    expect(
      svc.appendEvent({
        type: "action.created", incidentId: "i1", actor: resp,
        payload: { action_id: "a1", title: "Add alert", owner_id: "u-resp" },
      }),
    ).toBeTruthy();
    expect(() =>
      svc.appendEvent({
        type: "incident.severity_changed", incidentId: "i1", actor: resp,
        payload: { from_severity: "SEV1", to_severity: "SEV2" },
      }),
    ).toThrow(ValidationError);
  });

  it("AC13: viewer reads the full timeline but not audit events", () => {
    declare();
    svc.appendEvent({ type: "user.created", actor: admin, payload: { user_id: "u9" } });
    expect(svc.getTimeline(viewer, "i1").events).toHaveLength(1);
    expect(() => svc.getAuditEvents(viewer)).toThrow(PermissionDeniedError);
    expect(svc.getAuditEvents(admin).map((e) => e.type)).toEqual(["user.created"]);
  });

  it("sequence is gap-free per incident and independent across incidents", () => {
    declare("i1");
    declare("i2");
    svc.addNote(resp, "i1", "a");
    expect(svc.exportTimeline("internal", "i1").map((e) => e.sequence)).toEqual([1, 2]);
    expect(svc.exportTimeline("internal", "i2").map((e) => e.sequence)).toEqual([1]);
  });

  it("paging returns a cursor", () => {
    declare();
    for (let i = 0; i < 4; i++) svc.addNote(resp, "i1", `n${i}`);
    const p1 = svc.getTimeline(viewer, "i1", { limit: 3 });
    expect(p1.events).toHaveLength(3);
    const p2 = svc.getTimeline(viewer, "i1", { limit: 3, afterSequence: p1.nextAfterSequence! });
    expect(p2.events).toHaveLength(2);
    expect(p2.nextAfterSequence).toBeNull();
  });
});
