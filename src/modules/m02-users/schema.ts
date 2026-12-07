import type { Db } from "../../shared/db.js";

export function migrateUsers(db: Db): void {
  db.raw.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id             TEXT PRIMARY KEY,
      name           TEXT NOT NULL,
      email          TEXT NOT NULL,              -- stored lowercased
      role           TEXT NOT NULL CHECK (role IN ('admin','responder','viewer')),
      is_active      INTEGER NOT NULL DEFAULT 1,
      time_zone      TEXT NOT NULL DEFAULT 'UTC',
      created_at     TEXT NOT NULL,
      updated_at     TEXT NOT NULL,
      deactivated_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_users_email ON users (email);
    CREATE TABLE IF NOT EXISTS notification_preferences (
      user_id       TEXT NOT NULL REFERENCES users(id),
      event_type    TEXT NOT NULL,
      email_enabled INTEGER NOT NULL,
      updated_at    TEXT NOT NULL,
      PRIMARY KEY (user_id, event_type)
    );
  `);
}
