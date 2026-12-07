import { describe, it, expect, beforeEach } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config/index.js";
import { ServiceCatalog, type IncidentPort } from "../src/modules/m04-services/index.js";
import type { Role } from "../src/modules/m02-users/index.js";

const PW = "correct-horse";
let ctx: ReturnType<typeof createApp>;

async function mk(role: Role, name: string = role) {
  const u = ctx.users.insert({ name, email: `${name}@example.com`, role });
  await ctx.auth.setInitialPassword(u.id, PW);
  return u;
}
/** Minimal incident row so M03 accepts timeline events for this id (M05 tests cover real declares). */
function rawIncident(id: string, userId: string) {
  ctx.db.raw
    .prepare(
      "INSERT INTO incidents (id, ref_num, title, severity, state, commander_id, declared_by, declared_at) VALUES (?, ?, 't', 'SEV2', 'investigating', ?, ?, ?)",
    )
    .run(id, Math.floor(Math.random() * 1e9), userId, userId, new Date().toISOString());
}
const auditTypes = (admin: { id: string }) =>
  ctx.timeline.getAuditEvents({ kind: "user", userId: admin.id }).map((e) => e.type);

beforeEach(() => {
  ctx = createApp(loadConfig({ NODE_ENV: "test" }));
});

describe("M04 service catalog", () => {
  it("AC1: Admin creates a service: Operational, audited", async () => {
    const admin = await mk("admin", "ada");
    const s = ctx.services.createService(admin.id, { name: "Payments API", owningTeam: "Payments" });
    expect(s).toMatchObject({ name: "Payments API", status: "operational", archived: false });
    expect(auditTypes(admin)).toContain("service.created");
  });

  it("AC2: Responder cannot create a service", async () => {
    const r = await mk("responder", "rita");
    expect(() => ctx.services.createService(r.id, { name: "X", owningTeam: "T" })).toThrowError(/permission/i);
  });

  it("AC3: duplicate name (case-insensitive) rejected; reusable after archive", async () => {
    const admin = await mk("admin", "ada");
    const s = ctx.services.createService(admin.id, { name: "Payments API", owningTeam: "P" });
    expect(() => ctx.services.createService(admin.id, { name: "payments api", owningTeam: "P" })).toThrowError(/exists/);
    ctx.services.archiveService(admin.id, s.id);
    const again = ctx.services.createService(admin.id, { name: "payments api", owningTeam: "P" });
    expect(() => ctx.services.unarchiveService(admin.id, s.id)).toThrowError(/exists/);
    expect(again.archived).toBe(false);
  });

  it("AC4: bulk status change writes history, timeline entry and emits event", async () => {
    const admin = await mk("admin", "ada");
    const s = ctx.services.createService(admin.id, { name: "API", owningTeam: "P" });
    rawIncident("inc-12", admin.id);
    const seen: string[] = [];
    ctx.bus.subscribe("service.status_changed", (e) => void seen.push(e.type));
    const actor = { kind: "user" as const, userId: admin.id, name: "ada" };
    const [res] = ctx.services.bulkSetServiceStatus(actor, [{ serviceId: s.id, toStatus: "outage" }], "INC-12 declared", "inc-12");
    expect(res!.changed).toBe(true);
    const h = ctx.services.getStatusHistory(admin.id, s.id);
    expect(h.total).toBe(1);
    expect(h.items[0]).toMatchObject({
      fromStatus: "operational", toStatus: "outage", reason: "INC-12 declared", actorId: admin.id, incidentId: "inc-12",
    });
    expect(h.items[0]!.changedAt).toMatch(/Z$/);
    expect(ctx.timeline.getTimeline(actor, "inc-12").events.map((e) => e.type)).toEqual(["service.status_changed"]);
    await new Promise((r) => setTimeout(r, 5));
    expect(seen).toHaveLength(1);
  });

  it("AC5: setting the current status is a no-op", async () => {
    const admin = await mk("admin", "ada");
    const s = ctx.services.createService(admin.id, { name: "API", owningTeam: "P" });
    ctx.services.setServiceStatus(admin.id, s.id, "outage", "down");
    const r = ctx.services.setServiceStatus(admin.id, s.id, "outage", "still down");
    expect(r.change).toBeNull();
    expect(ctx.services.getStatusHistory(admin.id, s.id).total).toBe(1);
  });

  it("AC6: empty reason rejected, nothing changes", async () => {
    const admin = await mk("admin", "ada");
    const s = ctx.services.createService(admin.id, { name: "API", owningTeam: "P" });
    expect(() => ctx.services.setServiceStatus(admin.id, s.id, "degraded", "   ")).toThrowError(/Reason/);
    expect(ctx.services.getService(admin.id, s.id).service.status).toBe("operational");
  });

  it("AC7: archiving a service on an active incident is rejected", async () => {
    const admin = await mk("admin", "ada");
    const port: IncidentPort = {
      activeCommanderId: () => null,
      serviceHasActiveIncident: () => true,
      isServiceLinked: () => true,
    };
    const svc = new ServiceCatalog(ctx.db, ctx.auth, ctx.timeline, ctx.users, port);
    const s = svc.createService(admin.id, { name: "API", owningTeam: "P" });
    expect(() => svc.archiveService(admin.id, s.id)).toThrowError(/active incident/);
    expect(svc.getService(admin.id, s.id).service.archived).toBe(false);
  });

  it("AC8: archived services are hidden from default list but still resolve; status cannot be set", async () => {
    const admin = await mk("admin", "ada");
    const s = ctx.services.createService(admin.id, { name: "API", owningTeam: "P" });
    ctx.services.archiveService(admin.id, s.id);
    expect(ctx.services.listServices(admin.id)).toHaveLength(0);
    expect(ctx.services.listServices(admin.id, { includeArchived: true })).toHaveLength(1);
    expect(ctx.services.getService(admin.id, s.id).service.name).toBe("API");
    expect(() => ctx.services.setServiceStatus(admin.id, s.id, "outage", "x")).toThrowError(/Archived/);
  });

  it("AC9: Viewer and plain Responder cannot set status", async () => {
    const admin = await mk("admin", "ada");
    const v = await mk("viewer", "vic");
    const r = await mk("responder", "rita");
    const s = ctx.services.createService(admin.id, { name: "API", owningTeam: "P" });
    expect(() => ctx.services.setServiceStatus(v.id, s.id, "outage", "x", "inc-1")).toThrowError(/permission/i);
    expect(() => ctx.services.setServiceStatus(r.id, s.id, "outage", "x")).toThrowError(/permission/i);
    expect(ctx.services.listServices(v.id)).toHaveLength(1); // read access
  });

  it("IC of the linked active incident may set status; bulk is atomic", async () => {
    const admin = await mk("admin", "ada");
    const ic = await mk("responder", "ivy");
    const other = await mk("responder", "oli");
    const port: IncidentPort = {
      activeCommanderId: (i) => (i === "inc-1" ? ic.id : null),
      serviceHasActiveIncident: () => false,
      isServiceLinked: () => true,
    };
    const svc = new ServiceCatalog(ctx.db, ctx.auth, ctx.timeline, ctx.users, port);
    rawIncident("inc-1", admin.id);
    const a = svc.createService(admin.id, { name: "A", owningTeam: "P" });
    const b = svc.createService(admin.id, { name: "B", owningTeam: "P" });
    expect(svc.setServiceStatus(ic.id, a.id, "degraded", "slow", "inc-1").service.status).toBe("degraded");
    expect(() => svc.setServiceStatus(other.id, a.id, "outage", "x", "inc-1")).toThrowError(/permission/i);
    expect(() => svc.setServiceStatus(ic.id, a.id, "outage", "x", "inc-2")).toThrowError(/permission/i);
    svc.archiveService(admin.id, b.id);
    const actor = { kind: "user" as const, userId: admin.id, name: "ada" };
    expect(() =>
      svc.bulkSetServiceStatus(actor, [{ serviceId: a.id, toStatus: "outage" }, { serviceId: b.id, toStatus: "outage" }], "r", "inc-1"),
    ).toThrow();
    expect(svc.getService(admin.id, a.id).service.status).toBe("degraded"); // rolled back
  });

  it("history is immutable at the data layer", async () => {
    const admin = await mk("admin", "ada");
    const s = ctx.services.createService(admin.id, { name: "API", owningTeam: "P" });
    ctx.services.setServiceStatus(admin.id, s.id, "outage", "down");
    expect(() => ctx.db.raw.prepare("UPDATE service_status_changes SET reason='x'").run()).toThrow();
    expect(() => ctx.db.raw.prepare("DELETE FROM service_status_changes").run()).toThrow();
  });

  it("HTTP: auth required, admin-only create, status change visible in history", async () => {
    await mk("admin", "ada");
    await mk("viewer", "vic");
    await request(ctx.app).get("/services").expect(401);
    const at = (await ctx.auth.login("ada@example.com", PW)).token;
    const vt = (await ctx.auth.login("vic@example.com", PW)).token;
    const body = { name: "Search", owningTeam: "Core" };
    await request(ctx.app).post("/services").set("Authorization", `Bearer ${vt}`).send(body).expect(403);
    const c = await request(ctx.app).post("/services").set("Authorization", `Bearer ${at}`).send(body).expect(201);
    const id = c.body.service.id;
    await request(ctx.app).post(`/services/${id}/status`).set("Authorization", `Bearer ${at}`)
      .send({ status: "degraded", reason: "slow queries" }).expect(200);
    await request(ctx.app).post(`/services/${id}/status`).set("Authorization", `Bearer ${vt}`)
      .send({ status: "outage", reason: "x" }).expect(403);
    const h = await request(ctx.app).get(`/services/${id}/history`).set("Authorization", `Bearer ${vt}`).expect(200);
    expect(h.body.items).toHaveLength(1);
    await request(ctx.app).post(`/services/${id}/status`).set("Authorization", `Bearer ${at}`)
      .send({ status: "degraded", reason: "" }).expect(422);
  });
});
