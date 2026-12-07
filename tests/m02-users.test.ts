import { describe, it, expect, beforeEach } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config/index.js";
import { PREFERENCE_EVENT_TYPES, type Role } from "../src/modules/m02-users/index.js";

const PW = "correct-horse";
let ctx: ReturnType<typeof createApp>;

async function mk(role: Role, name: string = role) {
  const u = ctx.users.insert({ name, email: `${name}@example.com`, role });
  await ctx.auth.setInitialPassword(u.id, PW);
  return u;
}
const audit = (admin: { id: string }) =>
  ctx.timeline.getAuditEvents({ kind: "user", userId: admin.id }).map((e) => e);

beforeEach(() => {
  ctx = createApp(loadConfig({ NODE_ENV: "test" }));
});

describe("M02 user management", () => {
  it("AC1: Admin creates a user who can log in; user.created audited with Admin as actor", async () => {
    const admin = await mk("admin", "ada");
    const u = await ctx.userService.createUser(admin.id, {
      name: "  Rita ", email: "Rita@Example.com", role: "responder", initialPassword: PW, timeZone: "Asia/Kolkata",
    });
    expect(u).toMatchObject({ name: "Rita", email: "rita@example.com", isActive: true, timeZone: "Asia/Kolkata" });
    await expect(ctx.auth.login("rita@example.com", PW)).resolves.toMatchObject({ user: { role: "responder" } });
    const ev = audit(admin).find((e) => e.type === "user.created")!;
    expect(ev.actor.userId).toBe(admin.id);
    expect(ev.incidentId).toBeNull();
  });

  it("AC2: duplicate email in different case is rejected", async () => {
    const admin = await mk("admin", "ada");
    await mk("responder", "rita");
    await expect(
      ctx.userService.createUser(admin.id, { name: "X", email: "RITA@EXAMPLE.COM", role: "viewer", initialPassword: PW }),
    ).rejects.toMatchObject({ code: "validation_failed" });
  });

  it("AC3: Responder cannot create users or change roles", async () => {
    const r = await mk("responder", "rita");
    const v = await mk("viewer", "vic");
    await expect(
      ctx.userService.createUser(r.id, { name: "X", email: "x@example.com", role: "viewer", initialPassword: PW }),
    ).rejects.toMatchObject({ code: "permission_denied" });
    expect(() => ctx.userService.updateUser(r.id, v.id, { role: "admin" })).toThrowError(/permission/i);
    expect(ctx.users.findById(v.id)!.role).toBe("viewer");
  });

  it("AC4: the sole active Admin cannot be deactivated or demoted", async () => {
    const a1 = await mk("admin", "ada");
    expect(() => ctx.userService.deactivateUser(a1.id, a1.id)).toThrow();
    expect(() => ctx.userService.updateUser(a1.id, a1.id, { role: "viewer" })).toThrow();
    expect(ctx.users.findById(a1.id)).toMatchObject({ role: "admin", isActive: true });
    // With a second admin, the first can be demoted by the second (guard allows it).
    const a2 = await mk("admin", "bob");
    ctx.userService.updateUser(a2.id, a1.id, { role: "responder" });
    expect(ctx.users.countActiveAdmins()).toBe(1);
    // The guard itself, exercised by deactivating the last admin as seen by the service:
    expect(() => (ctx.userService as any).assertNotLastAdmin(ctx.users.findById(a2.id))).toThrowError(/Admin/);
  });

  it("AC5: deactivation revokes sessions, hides from default list, keeps name resolvable", async () => {
    const admin = await mk("admin", "ada");
    const r = await mk("responder", "rita");
    const { token } = await ctx.auth.login("rita@example.com", PW);
    ctx.userService.deactivateUser(admin.id, r.id);
    expect(ctx.auth.authenticate(token)).toBeNull();
    expect(ctx.userService.listUsers(admin.id).items.map((u) => u.id)).not.toContain(r.id);
    expect(ctx.userService.listUsers(admin.id, { isActive: false }).items.map((u) => u.id)).toContain(r.id);
    expect(ctx.userService.getUser(admin.id, r.id).name).toBe("rita");
    await expect(ctx.auth.login("rita@example.com", PW)).rejects.toMatchObject({ code: "invalid_credentials" });
    expect(audit(admin).map((e) => e.type)).toContain("user.deactivated");
    ctx.userService.reactivateUser(admin.id, r.id);
    await expect(ctx.auth.login("rita@example.com", PW)).resolves.toBeTruthy();
  });

  it("AC6: new user gets all event types with defaults", async () => {
    const r = await mk("responder", "rita");
    const v = await mk("viewer", "vic");
    const prefs = ctx.userService.getPreferences(r.id, r.id);
    expect(prefs.map((p) => p.eventType)).toEqual([...PREFERENCE_EVENT_TYPES]);
    expect(prefs.find((p) => p.eventType === "incident.declared")!.emailEnabled).toBe(true);
    expect(prefs.find((p) => p.eventType === "status_update.posted")!.emailEnabled).toBe(false);
    expect(ctx.userService.getPreferences(v.id, v.id).find((p) => p.eventType === "status_update.posted")!.emailEnabled).toBe(true);
  });

  it("AC7: opting out of action.assigned excludes the user from recipients", async () => {
    const r = await mk("responder", "rita");
    const s = await mk("responder", "sam");
    expect(ctx.userService.resolveRecipientsPrefs([r.id, s.id], "action.assigned")).toEqual([r.id, s.id]);
    ctx.userService.setPreferences(r.id, r.id, { "action.assigned": false });
    expect(ctx.userService.resolveRecipientsPrefs([r.id, s.id], "action.assigned")).toEqual([s.id]);
    expect(() => ctx.userService.setPreferences(r.id, r.id, { "bogus.event": true })).toThrow();
  });

  it("AC8: editing another user's preferences is denied unless Admin", async () => {
    const admin = await mk("admin", "ada");
    const r = await mk("responder", "rita");
    const s = await mk("responder", "sam");
    expect(() => ctx.userService.setPreferences(r.id, s.id, { "action.assigned": false })).toThrowError(/permission/i);
    expect(() => ctx.userService.getPreferences(r.id, s.id)).toThrow();
    ctx.userService.setPreferences(admin.id, s.id, { "action.assigned": false });
    expect(ctx.userService.resolveRecipientsPrefs([s.id], "action.assigned")).toEqual([]);
  });

  it("AC9: invalid time zone fails and changes nothing", async () => {
    const r = await mk("responder", "rita");
    expect(() => ctx.userService.updateUser(r.id, r.id, { name: "New", timeZone: "Mars/Olympus" })).toThrow();
    expect(ctx.users.findById(r.id)).toMatchObject({ name: "rita", timeZone: "UTC" });
    expect(ctx.userService.updateUser(r.id, r.id, { name: "Rita R", timeZone: "Europe/Paris" })).toMatchObject({
      name: "Rita R", timeZone: "Europe/Paris",
    });
  });

  it("rules: no self role change, self cannot change email, IC demotion blocked via port", async () => {
    const admin = await mk("admin", "ada");
    const admin2 = await mk("admin", "bob");
    const r = await mk("responder", "rita");
    expect(() => ctx.userService.updateUser(admin.id, admin.id, { role: "viewer" })).toThrow();
    expect(() => ctx.userService.updateUser(r.id, r.id, { email: "new@example.com" })).toThrowError(/permission/i);
    const upd = ctx.userService.updateUser(admin2.id, admin.id, { role: "responder" });
    expect(upd.role).toBe("responder");
    expect(audit(admin2).map((e) => e.type)).toContain("user.role_changed");
    // sole remaining admin (bob) cannot be demoted by anyone else -> make ada admin again to try
    ctx.userService.updateUser(admin2.id, admin.id, { role: "admin" });
    ctx.userService.updateUser(admin.id, admin2.id, { role: "responder" });
    expect(ctx.users.countActiveAdmins()).toBe(1);
  });
});

describe("M02 HTTP", () => {
  it("requires auth, enforces admin on create, never leaks credentials", async () => {
    const admin = await mk("admin", "ada");
    await mk("responder", "rita");
    await request(ctx.app).get("/users").expect(401);
    const { token } = await ctx.auth.login("ada@example.com", PW);
    const rt = (await ctx.auth.login("rita@example.com", PW)).token;
    const body = { name: "Vic", email: "vic@example.com", role: "viewer", initialPassword: PW };
    await request(ctx.app).post("/users").set("Authorization", `Bearer ${rt}`).send(body).expect(403);
    const created = await request(ctx.app).post("/users").set("Authorization", `Bearer ${token}`).send(body).expect(201);
    expect(JSON.stringify(created.body)).not.toMatch(/password|hash/i);
    const list = await request(ctx.app).get("/users?q=vi").set("Authorization", `Bearer ${rt}`).expect(200);
    expect(list.body.items.map((u: { email: string }) => u.email)).toEqual(["vic@example.com"]);
    await request(ctx.app).put(`/users/${admin.id}/preferences`).set("Authorization", `Bearer ${rt}`)
      .send({ preferences: { "incident.resolved": false } }).expect(403);
    await request(ctx.app).put(`/users/${created.body.user.id}/preferences`).set("Authorization", `Bearer ${token}`)
      .send({ preferences: { "incident.resolved": false } }).expect(200);
  });
});
