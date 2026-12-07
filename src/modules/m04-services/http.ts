import express from "express";
import { z } from "zod";
import { ah, parse } from "../m01-auth/http.js";
import { SERVICE_STATUSES, type ServiceCatalog } from "./service.js";

const status = z.enum(SERVICE_STATUSES);
const createBody = z.object({
  name: z.string().max(200),
  owningTeam: z.string().max(200),
  description: z.string().max(2000).optional(),
});
const updateBody = createBody.partial();
const listQuery = z.object({ includeArchived: z.enum(["true", "false"]).optional(), status: status.optional() });
const statusBody = z.object({
  status,
  reason: z.string().max(1000),
  incidentId: z.string().max(100).optional(),
});
const histQuery = z.object({
  from: z.string().max(40).optional(),
  to: z.string().max(40).optional(),
  limit: z.coerce.number().int().optional(),
  offset: z.coerce.number().int().optional(),
});

export function servicesRouter(svc: ServiceCatalog): express.Router {
  const r = express.Router();
  r.get("/", ah((req, res) => {
    const q = parse(listQuery, req.query);
    res.json({
      items: svc.listServices(req.user!.id, { status: q.status, includeArchived: q.includeArchived === "true" }),
    });
  }));
  r.post("/", ah((req, res) => {
    res.status(201).json({ service: svc.createService(req.user!.id, parse(createBody, req.body)) });
  }));
  r.get("/:id", ah((req, res) => res.json(svc.getService(req.user!.id, req.params.id!))));
  r.patch("/:id", ah((req, res) => {
    res.json({ service: svc.updateService(req.user!.id, req.params.id!, parse(updateBody, req.body)) });
  }));
  r.post("/:id/archive", ah((req, res) => res.json({ service: svc.archiveService(req.user!.id, req.params.id!) })));
  r.post("/:id/unarchive", ah((req, res) => res.json({ service: svc.unarchiveService(req.user!.id, req.params.id!) })));
  r.post("/:id/status", ah((req, res) => {
    const b = parse(statusBody, req.body);
    res.json(svc.setServiceStatus(req.user!.id, req.params.id!, b.status, b.reason, b.incidentId));
  }));
  r.get("/:id/history", ah((req, res) => {
    res.json(svc.getStatusHistory(req.user!.id, req.params.id!, parse(histQuery, req.query)));
  }));
  return r;
}
