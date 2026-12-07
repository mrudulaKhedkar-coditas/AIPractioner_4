import { createRequire } from "node:module";
import type { DatabaseSync as DatabaseSyncType } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

// Loaded via require: Vite (used by Vitest) cannot resolve the `node:sqlite` import.
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");

/**
 * Thin wrapper over node:sqlite adding a transaction helper with post-commit
 * hooks. Modules write their state change and its timeline event inside one
 * `tx()` call; `afterCommit` callbacks (e.g. event publishing) run only if the
 * outermost transaction commits, and are discarded on rollback.
 */
export class Db {
  readonly raw: DatabaseSyncType;
  private depth = 0;
  private pending: Array<() => void> = [];

  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.raw = new DatabaseSync(path);
    this.raw.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
  }

  get inTransaction(): boolean {
    return this.depth > 0;
  }

  /** Run `fn` atomically. Nested calls join the outer transaction. */
  tx<T>(fn: () => T): T {
    if (this.depth > 0) {
      this.depth++;
      try {
        return fn();
      } finally {
        this.depth--;
      }
    }
    this.raw.exec("BEGIN IMMEDIATE");
    this.depth = 1;
    try {
      const result = fn();
      this.raw.exec("COMMIT");
      this.depth = 0;
      const hooks = this.pending;
      this.pending = [];
      for (const h of hooks) {
        try {
          h();
        } catch (e) {
          console.error("afterCommit hook failed", e);
        }
      }
      return result;
    } catch (e) {
      this.depth = 0;
      this.pending = [];
      this.raw.exec("ROLLBACK");
      throw e;
    }
  }

  /** Run `fn` after the current transaction commits (immediately if none). */
  afterCommit(fn: () => void): void {
    if (this.depth > 0) this.pending.push(fn);
    else fn();
  }

  close(): void {
    this.raw.close();
  }
}
