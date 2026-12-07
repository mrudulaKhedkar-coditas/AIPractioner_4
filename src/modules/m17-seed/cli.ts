import { loadConfig } from "../../config/index.js";
import { createApp } from "../../app.js";
import { seedLoad } from "./seed.js";

const mode = process.argv[2] ?? "load";
const force = process.argv.includes("--force");

if (mode !== "load") {
  console.error(`Unsupported mode "${mode}". Only "load" exists so far (reset arrives with the full seed).`);
  process.exit(2);
}

try {
  const config = loadConfig();
  const ctx = createApp(config);
  const s = await seedLoad(ctx, config, { force });
  console.log(`Users:    ${s.users.created} created, ${s.users.skipped} skipped`);
  console.log(`Services: ${s.services.created} created, ${s.services.skipped} skipped`);
  console.log("\nDemo logins (demo-only password from SEED_DEMO_PASSWORD, default in .env.example):");
  for (const c of s.credentials) console.log(`  ${c.email.padEnd(24)} ${c.role}`);
  ctx.db.close();
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
