import express from "express";
import { z } from "zod";
import { ah, parse } from "../m01-auth/http.js";
import type { User } from "./repository.js";
import type { UserService } from "./service.js";

/** Public shape: never includes credential data. */
const view = (u: User) => ({
  id: u.id,
  name: u.isActive ? u.name : `${u.name} (deactivated)`,
  email: u.email,
  role: u.role,
  isActive: u.isActive,
  timeZone: u.timeZone,
  createdAt: u.createdAt,
  updatedAt: u.updatedAt,
  deactivatedAt: u.deactivatedAt,
});

const role = z.enum(["admin", "responder", "viewer"]);
const createBody = z.object({
  name: z.string().max(200),
  email: z.string().max(254),
  role,
  initialPassword: z.string().max(200),
  timeZone: z.string().max(64).optional(),
});
const updateBody = z.object({
  name: z.string().max(200).optional(),
  email: z.string().max(254).optional(),
  role: role.optional(),
  timeZone: z.string().max(64).optional(),
});
const listQuery = z.object({
  role: role.optional(),
  isActive: z.enum(["true", "false"]).optional(),
  q: z.string().max(100).optional(),
  limit: z.coerce.number().int().optional(),
  offset: z.coerce.number().int().optional(),
});
const prefsBody = z.object({ preferences: z.record(z.string(), z.boolean()) });

export function usersRouter(svc: UserService): express.Router {
  const r = express.Router();

  r.get("/", ah((req, res) => {
    const q = parse(listQuery, req.query);
    const { items, total } = svc.listUsers(req.user!.id, {
      ...q,
      isActive: q.isActive === undefined ? undefined : q.isActive === "true",
    });
    res.json({ items: items.map(view), total });
  }));

  r.post("/", ah(async (req, res) => {
    const b = parse(createBody, req.body);
    res.status(201).json({ user: view(await svc.createUser(req.user!.id, b)) });
  }));

  r.get("/:id", ah((req, res) => {
    res.json({ user: view(svc.getUser(req.user!.id, req.params.id!)) });
  }));

  r.patch("/:id", ah((req, res) => {
    res.json({ user: view(svc.updateUser(req.user!.id, req.params.id!, parse(updateBody, req.body))) });
  }));

  r.post("/:id/deactivate", ah((req, res) => {
    res.json({ user: view(svc.deactivateUser(req.user!.id, req.params.id!)) });
  }));

  r.post("/:id/reactivate", ah((req, res) => {
    res.json({ user: view(svc.reactivateUser(req.user!.id, req.params.id!)) });
  }));

  r.get("/:id/preferences", ah((req, res) => {
    res.json({ preferences: svc.getPreferences(req.user!.id, req.params.id!) });
  }));

  r.put("/:id/preferences", ah((req, res) => {
    const { preferences } = parse(prefsBody, req.body);
    res.json({ preferences: svc.setPreferences(req.user!.id, req.params.id!, preferences) });
  }));

  return r;
}
