import type { Db } from "../../shared/db.js";

export function migrateIncidents(db: Db): void {
  db.raw.exec(`
    CREATE TABLE IF NOT EXISTS incidents (
      id           TEXT PRIMARY KEY,
      ref_num      INTEGER NOT NULL UNIQUE,            -- human reference INC-<n>
      title        TEXT NOT NULL,
      description  TEXT NOT NULL DEFAULT '',
      severity     TEXT NOT NULL CHECK (severity IN ('SEV1','SEV2','SEV3')),
      state        TEXT NOT NULL CHECK (state IN ('investigating','identified','monitoring','resolved')),
      commander_id TEXT NOT NULL REFERENCES users(id),
      declared_by  TEXT NOT NULL REFERENCES users(id),
      declared_at  TEXT NOT NULL,
      resolved_at  TEXT,
      resolved_by  TEXT REFERENCES users(id),
      chat_room_id TEXT,
      chat_pending INTEGER NOT NULL DEFAULT 0,
      version      INTEGER NOT NULL DEFAULT 1           -- optimistic concurrency
    );
    CREATE INDEX IF NOT EXISTS ix_incidents_state ON incidents (state);
    CREATE INDEX IF NOT EXISTS ix_incidents_declared ON incidents (declared_at);

    CREATE TABLE IF NOT EXISTS incident_services (
      incident_id   TEXT NOT NULL REFERENCES incidents(id),
      service_id    TEXT NOT NULL REFERENCES services(id),
      status_set    TEXT NOT NULL,
      status_before TEXT NOT NULL,
      linked_at     TEXT NOT NULL,
      unlinked_at   TEXT,
      PRIMARY KEY (incident_id, service_id)
    );
    CREATE INDEX IF NOT EXISTS ix_is_service ON incident_services (service_id);

    CREATE TABLE IF NOT EXISTS incident_participants (
      incident_id      TEXT NOT NULL REFERENCES incidents(id),
      user_id          TEXT NOT NULL REFERENCES users(id),
      role_in_incident TEXT NOT NULL CHECK (role_in_incident IN ('commander','responder','observer')),
      added_by         TEXT NOT NULL REFERENCES users(id),
      joined_at        TEXT NOT NULL,
      PRIMARY KEY (incident_id, user_id)
    );
  `);
}
