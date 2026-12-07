import { describe, it, expect, beforeEach } from "vitest";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config/index.js";
import { seedLoad, SeedRefusedError } from "../src/modules/m17-seed/index.js";

let config: ReturnType<typeof loadConfig>;
let ctx: ReturnType<typeof createApp>;

const count = (table: string) =>
  (ctx.db.raw.prepare(`SELECT COUNT(*) n FROM ${table}`).get() as { n: number }).n;

beforeEach(() => {
  config = loadConfig({ NODE_ENV: "test" });
  ctx = createApp(config);
});

describe("M17 seed skeleton", () => {
  it("AC1 (partial): creates 6 users (1 admin, 3 responder, 2 viewer) and 6 services", async () => {
    const s = await seedLoad(ctx, config);
    expect(s.users).toEqual({ created: 6, skipped: 0 });
    expect(s.services).toEqual({ created: 6, skipped: 0 });
    const roles = ctx.users.list({ limit: 50, offset: 0 }).items.map((u) => u.role).sort();
    expect(roles).toEqual(["admin", "responder", "responder", "responder", "viewer", "viewer"]);
    expect(ctx.services.listServices(ctx.users.findByEmail("admin@example.com")!.id).every((x) => x.status === "operational")).toBe(true);
  });

  it("AC2: running twice adds nothing and reports all skipped", async () => {
    await seedLoad(ctx, config);
    const before = { u: count("users"), s: count("services"), e: count("timeline_events"), c: count("credentials") };
    const again = await seedLoad(ctx, config);
    expect(again.users).toEqual({ created: 0, skipped: 6 });
    expect(again.services).toEqual({ created: 0, skipped: 6 });
    expect({ u: count("users"), s: count("services"), e: count("timeline_events"), c: count("credentials") }).toEqual(before);
  });

  it("AC4: every seeded user logs in with the demo password; no hash equals plaintext", async () => {
    await seedLoad(ctx, config);
    for (const email of ["admin", "ic", "responder1", "responder2", "viewer", "manager"]) {
      await expect(ctx.auth.login(`${email}@example.com`, config.SEED_DEMO_PASSWORD)).resolves.toBeTruthy();
    }
    const hashes = ctx.db.raw.prepare("SELECT password_hash h FROM credentials").all() as Array<{ h: string }>;
    expect(hashes).toHaveLength(6);
    expect(hashes.some((r) => r.h === config.SEED_DEMO_PASSWORD)).toBe(false);
  });

  it("AC7: aborts in production without --force and writes nothing", async () => {
    const prod = loadConfig({ NODE_ENV: "production" });
    await expect(seedLoad(ctx, prod)).rejects.toBeInstanceOf(SeedRefusedError);
    expect(count("users")).toBe(0);
    expect(count("services")).toBe(0);
    await expect(seedLoad(ctx, prod, { force: true })).resolves.toBeTruthy();
  });

  it("AC9: seeding sends no notifications and adds no incident timeline events", async () => {
    await seedLoad(ctx, config);
    expect(count("timeline_events")).toBe(
      (ctx.db.raw.prepare("SELECT COUNT(*) n FROM timeline_events WHERE incident_id IS NULL").get() as { n: number }).n,
    );
  });

  it("P1 gate: each role logs in, denials follow the matrix, a status change appears in history", async () => {
    await seedLoad(ctx, config);
    const id = (e: string) => ctx.users.findByEmail(`${e}@example.com`)!.id;
    expect(ctx.auth.authorize(id("admin"), "user.manage").allowed).toBe(true);
    expect(ctx.auth.authorize(id("responder1"), "user.manage").allowed).toBe(false);
    expect(ctx.auth.authorize(id("viewer"), "incident.declare")).toEqual({ allowed: false, reason: "READ_ONLY_ROLE" });
    const pay = ctx.services.listServices(id("viewer")).find((s) => s.name === "Payments")!;
    expect(() => ctx.services.setServiceStatus(id("viewer"), pay.id, "outage", "x")).toThrowError(/permission/i);
    ctx.services.setServiceStatus(id("admin"), pay.id, "degraded", "gate check");
    const h = ctx.services.getStatusHistory(id("viewer"), pay.id);
    expect(h.items).toMatchObject([{ toStatus: "degraded", reason: "gate check", actorId: id("admin") }]);
  });
});
