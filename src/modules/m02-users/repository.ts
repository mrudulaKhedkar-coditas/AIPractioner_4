import { randomUUID } from "node:crypto";
import type { Db } from "../../shared/db.js";

export type Role = "admin" | "responder" | "viewer";

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  isActive: boolean;
  timeZone: string;
  createdAt: string;
  updatedAt: string;
  deactivatedAt: string | null;
}

interface Row {
  id: string;
  name: string;
  email: string;
  role: Role;
  is_active: number;
  time_zone: string;
  created_at: string;
  updated_at: string;
  deactivated_at: string | null;
}

const toUser = (r: Row): User => ({
  id: r.id,
  name: r.name,
  email: r.email,
  role: r.role,
  isActive: r.is_active === 1,
  timeZone: r.time_zone,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  deactivatedAt: r.deactivated_at,
});

/**
 * Storage access for users. Business rules (Admin-only, last-admin
 * protection, audit events) belong to the M02 service built later.
 */
export class UserRepository {
  constructor(private readonly db: Db) {}

  insert(u: { name: string; email: string; role: Role; timeZone?: string }): User {
    const now = new Date().toISOString();
    const id = randomUUID();
    this.db.raw
      .prepare(
        "INSERT INTO users (id, name, email, role, is_active, time_zone, created_at, updated_at) VALUES (?,?,?,?,1,?,?,?)",
      )
      .run(id, u.name.trim(), u.email.trim().toLowerCase(), u.role, u.timeZone ?? "UTC", now, now);
    return this.findById(id)!;
  }

  findById(id: string): User | null {
    const r = this.db.raw.prepare("SELECT * FROM users WHERE id = ?").get(id) as Row | undefined;
    return r ? toUser(r) : null;
  }

  findByEmail(email: string): User | null {
    const r = this.db.raw.prepare("SELECT * FROM users WHERE email = ?").get(email.trim().toLowerCase()) as
      | Row
      | undefined;
    return r ? toUser(r) : null;
  }

  update(id: string, patch: { name?: string; email?: string; role?: Role; timeZone?: string }): User {
    const sets: string[] = [];
    const args: string[] = [];
    if (patch.name !== undefined) (sets.push("name = ?"), args.push(patch.name.trim()));
    if (patch.email !== undefined) (sets.push("email = ?"), args.push(patch.email.trim().toLowerCase()));
    if (patch.role !== undefined) (sets.push("role = ?"), args.push(patch.role));
    if (patch.timeZone !== undefined) (sets.push("time_zone = ?"), args.push(patch.timeZone));
    sets.push("updated_at = ?");
    args.push(new Date().toISOString());
    this.db.raw.prepare(`UPDATE users SET ${sets.join(", ")} WHERE id = ?`).run(...args, id);
    return this.findById(id)!;
  }

  setActive(id: string, active: boolean): User {
    const now = new Date().toISOString();
    this.db.raw
      .prepare("UPDATE users SET is_active = ?, deactivated_at = ?, updated_at = ? WHERE id = ?")
      .run(active ? 1 : 0, active ? null : now, now, id);
    return this.findById(id)!;
  }

  countActiveAdmins(): number {
    const r = this.db.raw
      .prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND is_active = 1")
      .get() as { n: number };
    return r.n;
  }

  list(f: { role?: Role; isActive?: boolean; q?: string; limit: number; offset: number }): {
    items: User[];
    total: number;
  } {
    const where: string[] = [];
    const args: (string | number)[] = [];
    if (f.role) (where.push("role = ?"), args.push(f.role));
    if (f.isActive !== undefined) (where.push("is_active = ?"), args.push(f.isActive ? 1 : 0));
    if (f.q) {
      where.push("(name LIKE ? ESCAPE '!' OR email LIKE ? ESCAPE '!')");
      const like = `%${f.q.replace(/[!%_]/g, (c) => "!" + c)}%`;
      args.push(like, like);
    }
    const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const total = (this.db.raw.prepare(`SELECT COUNT(*) AS n FROM users ${w}`).get(...args) as { n: number }).n;
    const rows = this.db.raw
      .prepare(`SELECT * FROM users ${w} ORDER BY name COLLATE NOCASE, id LIMIT ? OFFSET ?`)
      .all(...args, f.limit, f.offset) as unknown as Row[];
    return { items: rows.map(toUser), total };
  }
}
