import { describe, it, expect } from "vitest";
import { EventBus } from "../src/shared/event-bus.js";

describe("EventBus", () => {
  it("delivers a published event to two subscribers", async () => {
    const bus = new EventBus();
    const a: string[] = [];
    const b: string[] = [];
    bus.subscribe("incident.declared", (e) => void a.push(e.type));
    bus.subscribe("*", (e) => void b.push(e.type));
    await bus.publish("incident.declared", { id: 1 }, { incidentId: "i1" });
    expect(a).toEqual(["incident.declared"]);
    expect(b).toEqual(["incident.declared"]);
  });

  it("isolates a failing subscriber", async () => {
    const bus = new EventBus();
    let ok = false;
    bus.subscribe("a.b", () => {
      throw new Error("boom");
    });
    bus.subscribe("a.b", () => {
      ok = true;
    });
    await bus.publish("a.b", {});
    expect(ok).toBe(true);
  });

  it("rejects bad event names", async () => {
    await expect(new EventBus().publish("BadName", {})).rejects.toThrow();
  });
});
