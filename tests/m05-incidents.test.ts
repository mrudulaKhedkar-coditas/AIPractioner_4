import { describe, it, expect, beforeEach } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config/index.js";
import type { Role } from "../src/modules/m02-users/index.js";

const PW = "correct-horse";
let ctx: ReturnType<typeof createApp>;

async function mk(role: Role, name: string = role) {
  const u = ctx.users.insert({ name, email: `${name}@example.com`, role });
  await ctx.auth.setInitialPassword(u.id, PW);
  return u;
}

interface World {
  admin: { id: string };
  alice: { id: string }; // responder, will be IC
  bob: { id: string }; // responder
  carl: { id: string }; // responder, not participant
  vic: { id: string }; // viewer
  pay: { id: string };
  db: { id: string };
}
let w: World;

async function world(): Promise<World> {
  const admin = await mk("admin", "ada");
  const alice = await mk("responder", "alice");
  const bob = await mk("responder", "bob");
  const carl = await mk("responder", "carl");
  const vic = await mk("viewer", "vic");
  const pay = ctx.services.createService(admin.id, { name: "Payments API", owningTeam: "P" });
  const db = ctx.services.createService(admin.id, { name: "Primary DB", owningTeam: "D" });
  return { admin, alice, bob, carl, vic, pay, db };
}

const declare = (by = () => w.alice.id, over: Record<string, unknown> = {}) =>
  ctx.incidents.declareIncident(by(), { title: "API 500s", severity: "SEV2", serviceIds: [w.pay.id], ...over } as never);
const types = (incidentId: string) =>
  ctx.timeline.exportTimeline("internal", incidentId).map((e) => e.type);
const status = (id: string) => ctx.services.getService(w.admin.id, id).service.status;

beforeEach(async () => {
  ctx = createApp(loadConfig({ NODE_ENV: "test" }));
  w = await world();
});

describe("M05 incident lifecycle", () => {
  it("AC1: Responder declares; IC, Degraded service, room, timeline entry and bus event", async () => {
    const seen: string[] = [];
    ctx.bus.subscribe("incident.declared", (e) => void seen.push(e.type));
    const d = declare();
    expect(d.incident).toMatchObject({ state: "investigating", severity: "SEV2", commanderId: w.alice.id, ref: "INC-1" });
    expect(d.incident.chatRoomId).toBeTruthy();
    expect(d.participants).toMatchObject([{ userId: w.alice.id, role: "commander" }]);
    expect(status(w.pay.id)).toBe("degraded");
    expect(d.services[0]).toMatchObject({ statusBefore: "operational", statusSet: "degraded" });
    expect(types(d.incident.id)).toEqual(["incident.declared", "participant.added", "service.status_changed"]);
    await new Promise((r) => setTimeout(r, 5));
    expect(seen).toEqual(["incident.declared"]);
  });

  it("SEV1 defaults to Outage, explicit status wins, worse status is never downgraded", async () => {
    const a = declare(undefined, { severity: "SEV1", serviceIds: [w.pay.id, w.db.id], serviceStatuses: { [w.db.id]: "degraded" } });
    expect(status(w.pay.id)).toBe("outage");
    expect(status(w.db.id)).toBe("degraded");
    expect(a.incident.ref).toBe("INC-1");
    const b = declare(undefined, { severity: "SEV3" }); // Payments already outage: stays
    expect(status(w.pay.id)).toBe("outage");
    expect(b.incident.ref).toBe("INC-2");
  });

  it("AC2: no services is a validation error and nothing persists", () => {
    expect(() => declare(undefined, { serviceIds: [] })).toThrowError(/service/i);
    expect(() => declare(undefined, { serviceIds: ["nope"] })).toThrowError(/Unknown service/);
    expect(() => declare(undefined, { title: "  " })).toThrow();
    expect((ctx.db.raw.prepare("SELECT COUNT(*) n FROM incidents").get() as { n: number }).n).toBe(0);
  });

  it("archived service cannot be declared against; failure rolls back everything", () => {
    ctx.services.archiveService(w.admin.id, w.db.id);
    expect(() => declare(undefined, { serviceIds: [w.pay.id, w.db.id] })).toThrowError(/archived/);
    expect(status(w.pay.id)).toBe("operational");
    expect((ctx.db.raw.prepare("SELECT COUNT(*) n FROM incidents").get() as { n: number }).n).toBe(0);
  });

  it("AC3: Viewer cannot declare", () => {
    expect(() => declare(() => w.vic.id)).toThrowError(/permission/i);
  });

  it("room failure does not fail the declare; incident is flagged chat_pending", async () => {
    ctx = createApp(loadConfig({ NODE_ENV: "test" }), {
      rooms: { createRoom: () => { throw new Error("boom"); } },
    });
    w = await world();
    const d = declare();
    expect(d.incident).toMatchObject({ chatPending: true, chatRoomId: null });
  });

  it("AC4: IC changes state; timeline records from, to, actor, UTC", () => {
    const d = declare();
    const u = ctx.incidents.changeState(w.alice.id, d.incident.id, "identified", "found it");
    expect(u.incident.state).toBe("identified");
    const ev = ctx.timeline.exportTimeline("internal", d.incident.id).find((e) => e.type === "incident.state_changed")!;
    expect(ev.payload).toMatchObject({ from_state: "investigating", to_state: "identified", note: "found it" });
    expect(ev.actor.userId).toBe(w.alice.id);
    expect(ev.occurredAt).toMatch(/Z$/);
  });

  it("state machine: illegal, same-state and direct-resolved transitions are rejected; regression allowed", () => {
    const id = declare().incident.id;
    const go = (s: never) => ctx.incidents.changeState(w.alice.id, id, s);
    expect(() => go("monitoring" as never)).toThrowError(/not allowed/);
    expect(() => go("investigating" as never)).toThrowError(/already/);
    expect(() => go("resolved" as never)).toThrowError(/resolveIncident/);
    go("identified" as never);
    go("monitoring" as never);
    expect(go("investigating" as never).incident.state).toBe("investigating");
  });

  it("AC5: non-IC Responder cannot change state or severity; Admin can", () => {
    const id = declare().incident.id;
    expect(() => ctx.incidents.changeState(w.bob.id, id, "identified")).toThrowError(/permission/i);
    expect(() => ctx.incidents.changeSeverity(w.bob.id, id, "SEV1")).toThrowError(/permission/i);
    expect(() => ctx.incidents.changeState(w.vic.id, id, "identified")).toThrowError(/permission/i);
    expect(ctx.incidents.changeState(w.admin.id, id, "identified").incident.state).toBe("identified");
    expect(ctx.incidents.getIncident(w.vic.id, id).incident.id).toBe(id); // read allowed
  });

  it("AC6: severity change logged; same value rejected", () => {
    const id = declare().incident.id;
    ctx.incidents.changeSeverity(w.alice.id, id, "SEV1", "worse");
    const ev = ctx.timeline.exportTimeline("internal", id).find((e) => e.type === "incident.severity_changed")!;
    expect(ev.payload).toMatchObject({ from_severity: "SEV2", to_severity: "SEV1", reason: "worse" });
    expect(() => ctx.incidents.changeSeverity(w.alice.id, id, "SEV1")).toThrowError(/already/);
  });

  it("AC7: handover to a non-participant; old IC stays a Responder participant; permissions swap", () => {
    const id = declare().incident.id;
    const u = ctx.incidents.changeCommander(w.alice.id, id, w.bob.id, "shift end");
    expect(u.incident.commanderId).toBe(w.bob.id);
    expect(Object.fromEntries(u.participants.map((p) => [p.userId, p.role]))).toEqual({
      [w.alice.id]: "responder",
      [w.bob.id]: "commander",
    });
    expect(types(id)).toContain("incident.commander_changed");
    expect(ctx.incidents.changeState(w.bob.id, id, "identified").incident.state).toBe("identified");
    expect(() => ctx.incidents.changeState(w.alice.id, id, "monitoring")).toThrowError(/permission/i);
  });

  it("AC8: handover to a Viewer or inactive user is rejected", async () => {
    const id = declare().incident.id;
    expect(() => ctx.incidents.changeCommander(w.alice.id, id, w.vic.id)).toThrowError(/Viewer/);
    ctx.users.setActive(w.carl.id, false);
    expect(() => ctx.incidents.changeCommander(w.alice.id, id, w.carl.id)).toThrowError(/inactive/);
    expect(ctx.incidentRepo.get(id)!.commanderId).toBe(w.alice.id);
  });

  it("AC9: resolve with a missing decision is rejected and changes nothing", () => {
    const id = declare(undefined, { serviceIds: [w.pay.id, w.db.id] }).incident.id;
    expect(() =>
      ctx.incidents.resolveIncident(w.alice.id, id, [{ serviceId: w.pay.id, to: "operational" }]),
    ).toThrowError(/decision is required/);
    expect(ctx.incidentRepo.get(id)!.state).toBe("investigating");
    expect(status(w.pay.id)).toBe("degraded");
  });

  it("AC10: complete decisions resolve: one restored, one left; incident.resolved emitted", async () => {
    const seen: string[] = [];
    ctx.bus.subscribe("incident.resolved", (e) => void seen.push(e.type));
    const id = declare(undefined, { serviceIds: [w.pay.id, w.db.id] }).incident.id;
    const r = ctx.incidents.resolveIncident(
      w.alice.id, id,
      [{ serviceId: w.pay.id, to: "operational" }, { serviceId: w.db.id, to: "leave" }],
      "fixed pool size",
    );
    expect(r.incident.state).toBe("resolved");
    expect(r.incident.resolvedAt).toMatch(/Z$/);
    expect(r.incident.resolvedBy).toBe(w.alice.id);
    expect(status(w.pay.id)).toBe("operational");
    expect(status(w.db.id)).toBe("degraded");
    const ev = ctx.timeline.exportTimeline("internal", id).find((e) => e.type === "incident.resolved")!;
    expect(ev.payload).toMatchObject({ summary: "fixed pool size" });
    expect(typeof ev.payload.duration_seconds).toBe("number");
    await new Promise((r2) => setTimeout(r2, 5));
    expect(seen).toEqual(["incident.resolved"]);
    // The service can now be archived (no active incident).
    expect(ctx.services.archiveService(w.admin.id, w.pay.id).archived).toBe(true);
  });

  it("AC11: preview flags a service shared with another unresolved incident, default leave", () => {
    const first = declare().incident;
    const second = declare(() => w.bob.id, { serviceIds: [w.pay.id, w.db.id] }).incident;
    const p = ctx.incidents.previewResolve(w.alice.id, first.id);
    expect(p).toMatchObject([{ serviceId: w.pay.id, otherActiveIncidents: [second.ref], defaultAction: "leave", proposedStatus: "operational" }]);
    const q = ctx.incidents.previewResolve(w.bob.id, second.id);
    expect(q.find((i) => i.serviceId === w.db.id)).toMatchObject({ defaultAction: "restore", otherActiveIncidents: [] });
  });

  it("AC12: resolved incident rejects state, severity, commander, participants and service changes", () => {
    const id = declare().incident.id;
    ctx.incidents.resolveIncident(w.alice.id, id, [{ serviceId: w.pay.id, to: "operational" }]);
    expect(() => ctx.incidents.changeState(w.alice.id, id, "identified")).toThrowError(/resolved/);
    expect(() => ctx.incidents.changeSeverity(w.alice.id, id, "SEV1")).toThrowError(/resolved/);
    expect(() => ctx.incidents.changeCommander(w.alice.id, id, w.bob.id)).toThrowError(/resolved/);
    expect(() => ctx.incidents.addParticipant(w.alice.id, id, w.bob.id)).toThrowError(/resolved/);
    expect(() => ctx.incidents.addAffectedService(w.alice.id, id, w.db.id)).toThrowError(/resolved/);
    expect(() => ctx.incidents.resolveIncident(w.alice.id, id, [])).toThrowError(/resolved/);
    // Timeline notes remain allowed after resolve.
    expect(ctx.timeline.addNote({ kind: "user", userId: w.alice.id }, id, "post-incident note").type).toBe("timeline.note_added");
  });

  it("participants: add, join, remove, Viewer refused, IC cannot be removed, outsider cannot add", () => {
    const id = declare().incident.id;
    ctx.incidents.addParticipant(w.alice.id, id, w.bob.id);
    ctx.incidents.joinIncident(w.carl.id, id);
    expect(ctx.incidents.getIncident(w.alice.id, id).participants).toHaveLength(3);
    expect(() => ctx.incidents.addParticipant(w.alice.id, id, w.vic.id)).toThrowError(/Viewer/);
    expect(() => ctx.incidents.joinIncident(w.vic.id, id)).toThrowError(/permission/i);
    expect(() => ctx.incidents.removeParticipant(w.alice.id, id, w.alice.id)).toThrowError(/commander/);
    ctx.incidents.removeParticipant(w.alice.id, id, w.carl.id);
    expect(types(id).filter((t) => t === "participant.removed")).toHaveLength(1);
    // A responder who is not a participant cannot add people; joining first makes them able to.
    expect(() => ctx.incidents.addParticipant(w.carl.id, id, w.carl.id)).toThrowError(/permission/i);
    // Idempotent re-add: no duplicate row or event.
    ctx.incidents.addParticipant(w.alice.id, id, w.bob.id);
    expect(types(id).filter((t) => t === "participant.added")).toHaveLength(3); // alice, bob, carl
  });

  it("affected services: link, unlink (keeps status), last one cannot be removed, relink works", () => {
    const id = declare().incident.id;
    ctx.incidents.addAffectedService(w.alice.id, id, w.db.id, "outage");
    expect(status(w.db.id)).toBe("outage");
    expect(() => ctx.incidents.addAffectedService(w.alice.id, id, w.db.id)).toThrowError(/already linked/);
    ctx.incidents.removeAffectedService(w.alice.id, id, w.db.id);
    expect(status(w.db.id)).toBe("outage");
    expect(ctx.incidentRepo.serviceHasActiveIncident(w.db.id)).toBe(false);
    expect(() => ctx.incidents.removeAffectedService(w.alice.id, id, w.pay.id)).toThrowError(/at least one/);
    ctx.incidents.addAffectedService(w.alice.id, id, w.db.id);
    expect(types(id).filter((t) => t.startsWith("incident.service_"))).toEqual([
      "incident.service_linked", "incident.service_unlinked", "incident.service_linked",
    ]);
  });

  it("active-incident coupling: service archive blocked; IC may set linked service status; M02 blocks demotion", async () => {
    const id = declare().incident.id;
    expect(() => ctx.services.archiveService(w.admin.id, w.pay.id)).toThrowError(/active incident/);
    expect(ctx.services.setServiceStatus(w.alice.id, w.pay.id, "outage", "worse", id).service.status).toBe("outage");
    expect(() => ctx.services.setServiceStatus(w.bob.id, w.pay.id, "operational", "x", id)).toThrowError(/permission/i);
    expect(() => ctx.services.setServiceStatus(w.alice.id, w.db.id, "outage", "x", id)).toThrowError(/permission/i);
    expect(() => ctx.userService.updateUser(w.admin.id, w.alice.id, { role: "viewer" })).toThrowError(/hand over/);
    expect(() => ctx.userService.deactivateUser(w.admin.id, w.alice.id)).toThrowError(/hand over/);
  });

  it("optimistic concurrency: stale expectedVersion is rejected", () => {
    const d = declare();
    ctx.incidents.changeSeverity(w.alice.id, d.incident.id, "SEV1");
    expect(() => ctx.incidents.changeState(w.alice.id, d.incident.id, "identified", undefined, d.incident.version)).toThrowError(
      /someone else/,
    );
  });

  it("M01 context: client-supplied commander/participant claims are ignored for a real incident", async () => {
    const id = declare().incident.id;
    expect(
      ctx.auth.authorize(w.bob.id, "incident.state.change", { incidentId: id, incidentCommanderId: w.bob.id }).allowed,
    ).toBe(false);
    expect(ctx.auth.authorize(w.alice.id, "incident.state.change", { incidentId: id }).allowed).toBe(true);
    expect(ctx.auth.authorize(w.bob.id, "chat.post", { incidentId: id, isParticipant: true }).allowed).toBe(false);
    // M03 now sees real participants: a participant Responder may add a note, an outsider may not.
    expect(() => ctx.timeline.addNote({ kind: "user", userId: w.carl.id }, id, "hi")).toThrowError(/permission/i);
    ctx.incidents.addParticipant(w.alice.id, id, w.carl.id);
    expect(ctx.timeline.addNote({ kind: "user", userId: w.carl.id }, id, "hi").type).toBe("timeline.note_added");
  });
});

describe("M05 HTTP", () => {
  it("declare, change, resolve over HTTP with role checks", async () => {
    const at = (await ctx.auth.login("alice@example.com", PW)).token;
    const bt = (await ctx.auth.login("bob@example.com", PW)).token;
    const vt = (await ctx.auth.login("vic@example.com", PW)).token;
    const H = (t: string) => ({ Authorization: `Bearer ${t}` });
    await request(ctx.app).post("/incidents").send({}).expect(401);
    const body = { title: "Checkout down", severity: "SEV1", serviceIds: [w.pay.id] };
    await request(ctx.app).post("/incidents").set(H(vt)).send(body).expect(403);
    await request(ctx.app).post("/incidents").set(H(at)).send({ ...body, serviceIds: [] }).expect(422);
    const d = await request(ctx.app).post("/incidents").set(H(at)).send(body).expect(201);
    const id = d.body.incident.id;
    await request(ctx.app).post(`/incidents/${id}/state`).set(H(bt)).send({ state: "identified" }).expect(403);
    await request(ctx.app).post(`/incidents/${id}/state`).set(H(at)).send({ state: "identified" }).expect(200);
    await request(ctx.app).post(`/incidents/${id}/state`).set(H(at)).send({ state: "bogus" }).expect(422);
    await request(ctx.app).get(`/incidents/${id}`).set(H(vt)).expect(200);
    await request(ctx.app).get("/incidents/missing").set(H(at)).expect(404);
    const pv = await request(ctx.app).get(`/incidents/${id}/resolve-preview`).set(H(at)).expect(200);
    expect(pv.body.items[0].defaultAction).toBe("restore");
    await request(ctx.app).post(`/incidents/${id}/resolve`).set(H(at)).send({ restorations: [] }).expect(422);
    const r = await request(ctx.app).post(`/incidents/${id}/resolve`).set(H(at))
      .send({ restorations: [{ serviceId: w.pay.id, to: "operational" }] }).expect(200);
    expect(r.body.incident.state).toBe("resolved");
    await request(ctx.app).post(`/incidents/${id}/severity`).set(H(at)).send({ severity: "SEV3" }).expect(409);
    // The permissions endpoint derives IC status server-side even if the client claims otherwise.
    const perms = await request(ctx.app).get(`/auth/permissions?incidentId=${id}&incidentCommanderId=${w.bob.id}`).set(H(bt)).expect(200);
    expect(perms.body.permissions).not.toContain("incident.resolve");
  });
});
