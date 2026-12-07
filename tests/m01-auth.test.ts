import { describe, it, expect, beforeEach } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config/index.js";
import { PermissionDeniedError, UnauthenticatedError, ValidationError } from "../src/shared/errors.js";
import { PERMISSION_KEYS, PERMISSION_MATRIX } from "../src/modules/m01-auth/index.js";
import type { Role } from "../src/modules/m02-users/index.js";

const PW = "correct-horse";
let clock = new Date("2026-12-07T10:00:00.000Z");
let ctx: ReturnType<typeof createApp>;

async function mkUser(role: Role, name: string = role) {
  const u = ctx.users.insert({ name, email: `${name}@example.com`, role });
  await ctx.auth.setInitialPassword(u.id, PW);
  return u;
}

beforeEach(() => {
  clock = new Date("2026-12-07T10:00:00.000Z");
  ctx = createApp(loadConfig({ NODE_ENV: "test" }), { auth: { now: () => clock } });
});

describe("M01 auth", () => {
  it("AC1: correct credentials issue a session; get_current_user returns role", async () => {
    await mkUser("responder", "rita");
    const { token, user } = await ctx.auth.login("RITA@example.com", PW);
    expect(user.role).toBe("responder");
    expect(ctx.auth.getCurrentUser(token).role).toBe("responder");
  });

  it("AC2: wrong password and unknown email fail identically, and are audited", async () => {
    await mkUser("responder", "rita");
    const a = await ctx.auth.login("rita@example.com", "wrong-password").catch((e) => e);
    const b = await ctx.auth.login("nobody@example.com", "wrong-password").catch((e) => e);
    expect(a.code).toBe("invalid_credentials");
    expect({ code: a.code, message: a.message, status: a.status }).toEqual({
      code: b.code, message: b.message, status: b.status,
    });
    const admin = await mkUser("admin", "ada");
    const audit = ctx.timeline.getAuditEvents({ kind: "user", userId: admin.id }).map((e) => e.type);
    expect(audit.filter((t) => t === "auth.login_failed")).toHaveLength(2);
  });

  it("AC3: 5 failures lock the account, even for the right password, until 15 minutes pass", async () => {
    await mkUser("responder", "rita");
    for (let i = 0; i < 5; i++) await ctx.auth.login("rita@example.com", "nope-nope").catch(() => {});
    await expect(ctx.auth.login("rita@example.com", PW)).rejects.toMatchObject({ code: "invalid_credentials" });
    const admin = await mkUser("admin", "ada");
    expect(ctx.timeline.getAuditEvents({ kind: "user", userId: admin.id }).map((e) => e.type)).toContain(
      "auth.account_locked",
    );
    clock = new Date(clock.getTime() + 16 * 60_000);
    await expect(ctx.auth.login("rita@example.com", PW)).resolves.toMatchObject({ user: { role: "responder" } });
  });

  it("AC4: Viewer is denied write permissions with READ_ONLY_ROLE and nothing changes", async () => {
    const v = await mkUser("viewer", "vic");
    for (const key of ["chat.post", "action.create", "incident.state.change", "incident.declare"]) {
      expect(ctx.auth.authorize(v.id, key, { isParticipant: true })).toEqual({ allowed: false, reason: "READ_ONLY_ROLE" });
    }
    expect(() => ctx.auth.assert(v.id, "chat.post")).toThrow(PermissionDeniedError);
  });

  it("AC5: non-IC Responder cannot resolve (FORBIDDEN_ROLE); the IC can", async () => {
    const r = await mkUser("responder", "rita");
    const other = await mkUser("responder", "rob");
    expect(ctx.auth.authorize(r.id, "incident.resolve", { incidentCommanderId: other.id })).toEqual({
      allowed: false, reason: "FORBIDDEN_ROLE",
    });
    expect(ctx.auth.authorize(r.id, "incident.resolve", { incidentCommanderId: r.id }).allowed).toBe(true);
  });

  it("AC6: Admin is allowed every IC operation on any incident", async () => {
    const a = await mkUser("admin", "ada");
    const icKeys = PERMISSION_KEYS.filter((k) => PERMISSION_MATRIX[k][1] === "Y");
    for (const k of icKeys) expect(ctx.auth.authorize(a.id, k, { incidentCommanderId: "someone-else" }).allowed).toBe(true);
  });

  it("AC7: Responder who is not a participant cannot post chat (NOT_PARTICIPANT)", async () => {
    const r = await mkUser("responder", "rita");
    expect(ctx.auth.authorize(r.id, "chat.post", { isParticipant: false })).toEqual({
      allowed: false, reason: "NOT_PARTICIPANT",
    });
    expect(ctx.auth.authorize(r.id, "chat.post", { isParticipant: true }).allowed).toBe(true);
  });

  it("AC8: sessions of a deactivated user are rejected", async () => {
    const u = await mkUser("responder", "rita");
    const { token } = await ctx.auth.login("rita@example.com", PW);
    ctx.db.raw.prepare("UPDATE users SET is_active = 0 WHERE id = ?").run(u.id);
    expect(ctx.auth.authenticate(token)).toBeNull();
    expect(() => ctx.auth.getCurrentUser(token)).toThrow(UnauthenticatedError);
    await expect(ctx.auth.login("rita@example.com", PW)).rejects.toMatchObject({ code: "invalid_credentials" });
  });

  it("AC9: expired and revoked tokens are unauthenticated; activity slides expiry", async () => {
    await mkUser("responder", "rita");
    const a = await ctx.auth.login("rita@example.com", PW);
    ctx.auth.logout(a.token);
    expect(ctx.auth.authenticate(a.token)).toBeNull();

    const b = await ctx.auth.login("rita@example.com", PW);
    clock = new Date(clock.getTime() + 11 * 3_600_000);
    expect(ctx.auth.authenticate(b.token)).not.toBeNull(); // slides window
    clock = new Date(clock.getTime() + 11 * 3_600_000);
    expect(ctx.auth.authenticate(b.token)).not.toBeNull();
    clock = new Date(clock.getTime() + 13 * 3_600_000);
    expect(ctx.auth.authenticate(b.token)).toBeNull();
    expect(ctx.auth.authenticate("garbage")).toBeNull();
  });

  it("AC10: no plaintext password or raw token is stored", async () => {
    await mkUser("responder", "rita");
    const { token } = await ctx.auth.login("rita@example.com", PW);
    const cred = ctx.db.raw.prepare("SELECT password_hash FROM credentials").get() as { password_hash: string };
    expect(cred.password_hash).not.toContain(PW);
    expect(cred.password_hash.startsWith("scrypt$")).toBe(true);
    const dump = JSON.stringify(ctx.db.raw.prepare("SELECT * FROM sessions").all()) +
      JSON.stringify(ctx.db.raw.prepare("SELECT payload FROM timeline_events").all());
    expect(dump).not.toContain(token);
    expect(dump).not.toContain(PW);
  });

  it("set_password revokes sessions; change_password validates and keeps the current session", async () => {
    const admin = await mkUser("admin", "ada");
    const u = await mkUser("responder", "rita");
    const s1 = await ctx.auth.login("rita@example.com", PW);
    await ctx.auth.setPassword(admin.id, u.id, "brand-new-pass");
    expect(ctx.auth.authenticate(s1.token)).toBeNull();
    await expect(ctx.auth.setPassword(u.id, u.id, "another-pass1")).rejects.toThrow(PermissionDeniedError);

    const s2 = await ctx.auth.login("rita@example.com", "brand-new-pass");
    const s3 = await ctx.auth.login("rita@example.com", "brand-new-pass");
    await expect(ctx.auth.changePassword(s2.token, "wrong", "newpass-123")).rejects.toThrow(ValidationError);
    await expect(ctx.auth.changePassword(s2.token, "brand-new-pass", "short")).rejects.toThrow(ValidationError);
    await ctx.auth.changePassword(s2.token, "brand-new-pass", "newpass-123");
    expect(ctx.auth.authenticate(s2.token)).not.toBeNull();
    expect(ctx.auth.authenticate(s3.token)).toBeNull();
  });

  it("role changes apply on the next request", async () => {
    const u = await mkUser("responder", "rita");
    expect(ctx.auth.authorize(u.id, "incident.declare").allowed).toBe(true);
    ctx.db.raw.prepare("UPDATE users SET role = 'viewer' WHERE id = ?").run(u.id);
    expect(ctx.auth.authorize(u.id, "incident.declare").allowed).toBe(false);
  });

  it("self-only cell: viewer edits own preferences but not another user's", async () => {
    const v = await mkUser("viewer", "vic");
    expect(ctx.auth.authorize(v.id, "user.preferences.edit_own", { ownerId: v.id }).allowed).toBe(true);
    expect(ctx.auth.authorize(v.id, "user.preferences.edit_own", { ownerId: "x" }).allowed).toBe(false);
  });

  it("every matrix row has four cells and per-role expectations hold for key rows", async () => {
    const roles = { admin: await mkUser("admin"), responder: await mkUser("responder"), viewer: await mkUser("viewer") };
    for (const k of PERMISSION_KEYS) expect(PERMISSION_MATRIX[k]).toHaveLength(4);
    const expected: Record<string, [boolean, boolean, boolean]> = {
      // [admin, responder (participant, not IC), viewer]
      "user.manage": [true, false, false],
      "service.manage": [true, false, false],
      "incident.declare": [true, true, false],
      "incident.resolve": [true, false, false],
      "chat.read": [true, true, false],
      "action.create": [true, false, false],
      "timeline.view": [true, true, true],
      "postmortem.edit": [true, true, false],
      "postmortem.publish": [true, false, false],
      "postmortem.view_published": [true, true, true],
      "email.outbox.view": [true, false, false],
      "audit.view": [true, false, false],
    };
    for (const [key, [a, r, v]] of Object.entries(expected)) {
      const c = { isParticipant: true };
      expect(ctx.auth.authorize(roles.admin.id, key, c).allowed, `admin ${key}`).toBe(a);
      expect(ctx.auth.authorize(roles.responder.id, key, c).allowed, `responder ${key}`).toBe(r);
      expect(ctx.auth.authorize(roles.viewer.id, key, c).allowed, `viewer ${key}`).toBe(v);
    }
    expect(ctx.auth.listPermissionsFor(roles.viewer.id)).toContain("timeline.view");
    expect(ctx.auth.listPermissionsFor(roles.viewer.id)).not.toContain("chat.post");
  });
});

describe("M01 http", () => {
  it("rejects unauthenticated calls to protected and unknown routes; /health and login are public", async () => {
    expect((await request(ctx.app).get("/health")).status).toBe(200);
    expect((await request(ctx.app).get("/auth/me")).status).toBe(401);
    expect((await request(ctx.app).get("/anything-else")).status).toBe(401);
    expect((await request(ctx.app).post("/auth/login").send({})).status).toBe(422);
  });

  it("login, me, permissions, logout flow", async () => {
    await mkUser("viewer", "vic");
    const bad = await request(ctx.app).post("/auth/login").send({ email: "vic@example.com", password: "nope-nope" });
    expect(bad.status).toBe(401);
    const login = await request(ctx.app).post("/auth/login").send({ email: "vic@example.com", password: PW });
    expect(login.status).toBe(200);
    const h = { Authorization: `Bearer ${login.body.token}` };
    expect((await request(ctx.app).get("/auth/me").set(h)).body.user.role).toBe("viewer");
    const perms = (await request(ctx.app).get("/auth/permissions").set(h)).body.permissions as string[];
    expect(perms).toContain("timeline.view");
    expect(perms).not.toContain("chat.post");
    expect((await request(ctx.app).post("/auth/logout").set(h)).status).toBe(200);
    expect((await request(ctx.app).get("/auth/me").set(h)).status).toBe(401);
  });
});
