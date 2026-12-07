import type { Db } from "../../shared/db.js";

/** Creates the append-only event store. Idempotent. */
export function migrateTimeline(db: Db): void {
  db.raw.exec(`
    CREATE TABLE IF NOT EXISTS timeline_events (
      id                  TEXT PRIMARY KEY,
      incident_id         TEXT,
      scope               TEXT NOT NULL,            -- incident_id, or '' for audit events
      type                TEXT NOT NULL,
      actor_kind          TEXT NOT NULL CHECK (actor_kind IN ('user','system')),
      actor_user_id       TEXT,
      actor_name_snapshot TEXT,
      occurred_at         TEXT NOT NULL,            -- UTC ISO-8601, ms precision
      sequence            INTEGER NOT NULL,
      payload             TEXT NOT NULL,            -- JSON
      source_ref_entity   TEXT,
      source_ref_id       TEXT,
      idempotency_key     TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_events_scope_seq ON timeline_events (scope, sequence);
    CREATE UNIQUE INDEX IF NOT EXISTS ux_events_idem
      ON timeline_events (scope, type, idempotency_key) WHERE idempotency_key IS NOT NULL;
    CREATE INDEX IF NOT EXISTS ix_events_incident_time ON timeline_events (incident_id, occurred_at, sequence);
    CREATE INDEX IF NOT EXISTS ix_events_type ON timeline_events (type);

    CREATE TRIGGER IF NOT EXISTS trg_events_no_update
      BEFORE UPDATE ON timeline_events
      BEGIN SELECT RAISE(ABORT, 'timeline_events is append-only'); END;
    CREATE TRIGGER IF NOT EXISTS trg_events_no_delete
      BEFORE DELETE ON timeline_events
      BEGIN SELECT RAISE(ABORT, 'timeline_events is append-only'); END;
  `);
}
