import type { Db } from "../../shared/db.js";

export function migrateAuth(db: Db): void {
  db.raw.exec(`
    CREATE TABLE IF NOT EXISTS credentials (
      user_id             TEXT PRIMARY KEY REFERENCES users(id),
      password_hash       TEXT NOT NULL,
      failed_attempts     INTEGER NOT NULL DEFAULT 0,
      locked_until        TEXT,
      password_changed_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      id_hash      TEXT PRIMARY KEY,          -- sha256 of the token; the token itself is never stored
      user_id      TEXT NOT NULL REFERENCES users(id),
      created_at   TEXT NOT NULL,
      expires_at   TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      revoked_at   TEXT
    );
    CREATE INDEX IF NOT EXISTS ix_sessions_user ON sessions (user_id);
  `);
}
