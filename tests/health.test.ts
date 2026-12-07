import { describe, it, expect } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config/index.js";

describe("skeleton", () => {
  it("health route responds ok", async () => {
    const { app } = createApp(loadConfig({ NODE_ENV: "test" }));
    const res = await request(app).get("/health");
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");
    expect(res.body.emailMode).toBe("sandbox");
  });

  it("smtp mode without a host fails fast", () => {
    expect(() => loadConfig({ EMAIL_MODE: "smtp" })).toThrow();
  });
});
