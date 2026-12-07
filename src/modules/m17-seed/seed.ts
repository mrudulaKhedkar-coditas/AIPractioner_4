import type { Config } from "../../config/index.js";
import { AppError } from "../../shared/errors.js";
import type { Role } from "../m02-users/repository.js";
import type { createApp } from "../../app.js";

type Ctx = Pick<ReturnType<typeof createApp>, "users" | "userService" | "services" | "auth">;

export interface DemoUser {
  name: string;
  email: string;
  role: Role;
  /** Documentation only: IC is a per-incident designation, not a stored role (M01). */
  label: string;
}

export const DEMO_USERS: readonly DemoUser[] = [
  { name: "Alex Admin", email: "admin@example.com", role: "admin", label: "Admin" },
  { name: "Priya Commander", email: "ic@example.com", role: "responder", label: "Incident Commander (Responder)" },
  { name: "Sam Responder", email: "responder1@example.com", role: "responder", label: "Responder" },
  { name: "Dana Responder", email: "responder2@example.com", role: "responder", label: "Responder" },
  { name: "Vic Viewer", email: "viewer@example.com", role: "viewer", label: "Viewer" },
  { name: "Maya Manager", email: "manager@example.com", role: "viewer", label: "Viewer" },
];

export const DEMO_SERVICES = [
  { name: "Customer API", owningTeam: "Platform" },
  { name: "Web App", owningTeam: "Frontend" },
  { name: "Payments", owningTeam: "Payments" },
  { name: "Authentication", owningTeam: "Identity" },
  { name: "Primary Database", owningTeam: "Data" },
  { name: "Notifications", owningTeam: "Platform" },
] as const;

export interface SeedSummary {
  users: { created: number; skipped: number };
  services: { created: number; skipped: number };
  credentials: Array<{ email: string; role: string }>;
}

export class SeedRefusedError extends AppError {
  constructor() {
    super("seed_refused", "Refusing to seed: environment is production (pass --force to override)", 400);
  }
}

/**
 * Skeleton seed (M17 build step 1): users and services only, via module
 * operations so validation, hashing and audit events apply. Idempotent:
 * existing users (by email) and services (by name) are left untouched.
 */
export async function seedLoad(
  ctx: Ctx,
  config: Pick<Config, "NODE_ENV" | "SEED_DEMO_PASSWORD">,
  opts: { force?: boolean } = {},
): Promise<SeedSummary> {
  if (config.NODE_ENV === "production" && !opts.force) throw new SeedRefusedError();

  const summary: SeedSummary = {
    users: { created: 0, skipped: 0 },
    services: { created: 0, skipped: 0 },
    credentials: DEMO_USERS.map((u) => ({ email: u.email, role: u.label })),
  };

  // The admin acts for everything else, so it is created first. A brand-new
  // admin has no actor to authorise it, so it goes through the repository.
  const adminDef = DEMO_USERS[0]!;
  let admin = ctx.users.findByEmail(adminDef.email);
  if (!admin) {
    admin = ctx.users.insert({ name: adminDef.name, email: adminDef.email, role: adminDef.role });
    await ctx.auth.setInitialPassword(admin.id, config.SEED_DEMO_PASSWORD);
    summary.users.created++;
  } else {
    summary.users.skipped++;
  }

  for (const u of DEMO_USERS.slice(1)) {
    if (ctx.users.findByEmail(u.email)) {
      summary.users.skipped++;
      continue;
    }
    await ctx.userService.createUser(admin.id, {
      name: u.name,
      email: u.email,
      role: u.role,
      initialPassword: config.SEED_DEMO_PASSWORD,
    });
    summary.users.created++;
  }

  const existing = new Set(ctx.services.listServices(admin.id, { includeArchived: true }).map((s) => s.name.toLowerCase()));
  for (const s of DEMO_SERVICES) {
    if (existing.has(s.name.toLowerCase())) {
      summary.services.skipped++;
      continue;
    }
    ctx.services.createService(admin.id, { name: s.name, owningTeam: s.owningTeam });
    summary.services.created++;
  }
  return summary;
}
