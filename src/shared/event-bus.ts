/**
 * Shared in-process event bus. Domain events are named `<entity>.<action>`
 * (e.g. `incident.declared`). A failing subscriber never blocks others.
 */
export interface DomainEvent<P = unknown> {
  type: string;
  payload: P;
  actorId: string | null;
  incidentId: string | null;
  occurredAt: string; // UTC ISO-8601
}

export type Handler = (event: DomainEvent) => void | Promise<void>;

export class EventBus {
  private handlers = new Map<string, Set<Handler>>();

  /** Subscribe to an exact event type, or "*" for all. Returns an unsubscribe fn. */
  subscribe(type: string, handler: Handler): () => void {
    let set = this.handlers.get(type);
    if (!set) this.handlers.set(type, (set = new Set()));
    const s = set;
    s.add(handler);
    return () => s.delete(handler);
  }

  async publish<P>(
    type: string,
    payload: P,
    ctx: { actorId?: string | null; incidentId?: string | null } = {},
  ): Promise<DomainEvent<P>> {
    if (!/^[a-z_]+\.[a-z_]+$/.test(type)) throw new Error(`Bad event name: ${type}`);
    const event: DomainEvent<P> = {
      type,
      payload,
      actorId: ctx.actorId ?? null,
      incidentId: ctx.incidentId ?? null,
      occurredAt: new Date().toISOString(),
    };
    const targets = [...(this.handlers.get(type) ?? []), ...(this.handlers.get("*") ?? [])];
    await Promise.allSettled(targets.map(async (h) => h(event)));
    return event;
  }
}
