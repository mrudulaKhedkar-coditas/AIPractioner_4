import type { Db } from "../../shared/db.js";

export function migrateServices(db: Db): void {
  db.raw.exec(`
    CREATE TABLE IF NOT EXISTS services (
      id                TEXT PRIMARY KEY,
      name              TEXT NOT NULL,
      name_key          TEXT NOT NULL,              -- lowercased name for uniqueness
      description       TEXT NOT NULL DEFAULT '',
      owning_team       TEXT NOT NULL,
      status            TEXT NOT NULL DEFAULT 'operational' CHECK (status IN ('operational','degraded','outage')),
      status_changed_at TEXT NOT NULL,
      archived          INTEGER NOT NULL DEFAULT 0,
      created_at        TEXT NOT NULL,
      updated_at        TEXT NOT NULL
    );
    -- Names are unique among non-archived services only.
    CREATE UNIQUE INDEX IF NOT EXISTS ux_services_active_name ON services (name_key) WHERE archived = 0;

    CREATE TABLE IF NOT EXISTS service_status_changes (
      id          TEXT PRIMARY KEY,
      service_id  TEXT NOT NULL REFERENCES services(id),
      from_status TEXT NOT NULL,
      to_status   TEXT NOT NULL,
      reason      TEXT NOT NULL,
      actor_id    TEXT,
      incident_id TEXT,
      changed_at  TEXT NOT NULL,
      seq         INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS ix_ssc_service ON service_status_changes (service_id, changed_at);
    -- History is immutable (spec section 6).
    CREATE TRIGGER IF NOT EXISTS trg_ssc_no_update BEFORE UPDATE ON service_status_changes
      BEGIN SELECT RAISE(ABORT, 'service status history is immutable'); END;
    CREATE TRIGGER IF NOT EXISTS trg_ssc_no_delete BEFORE DELETE ON service_status_changes
      BEGIN SELECT RAISE(ABORT, 'service status history is immutable'); END;
  `);
}
