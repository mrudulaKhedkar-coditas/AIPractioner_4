import { z } from "zod";

const emptyToUndef = (v: unknown) => (v === "" ? undefined : v);

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().default(3000),
  DB_PATH: z.string().default("./data/app.db"),
  EMAIL_MODE: z.enum(["sandbox", "smtp"]).default("sandbox"),
  SMTP_HOST: z.preprocess(emptyToUndef, z.string().optional()),
  SMTP_PORT: z.preprocess(emptyToUndef, z.coerce.number().int().default(587)),
  SMTP_USER: z.preprocess(emptyToUndef, z.string().optional()),
  SMTP_PASS: z.preprocess(emptyToUndef, z.string().optional()),
  SMTP_FROM: z.string().default("incidents@example.com"),
  /** Shared demo-only password for seeded users (M17). */
  SEED_DEMO_PASSWORD: z.string().min(8).default("Demo!2026"),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const cfg = schema.parse(env);
  if (cfg.EMAIL_MODE === "smtp" && !cfg.SMTP_HOST) {
    throw new Error("EMAIL_MODE=smtp requires SMTP_HOST");
  }
  return cfg;
}
