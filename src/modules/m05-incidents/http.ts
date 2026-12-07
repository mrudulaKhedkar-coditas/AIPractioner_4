import express from "express";
import { z } from "zod";
import { ah, parse } from "../m01-auth/http.js";
import { SERVICE_STATUSES } from "../m04-services/index.js";
import { SEVERITIES, STATES } from "./repository.js";
import type { IncidentService } from "./service.js";

const status = z.enum(SERVICE_STATUSES);
const severity = z.enum(SEVERITIES);
const version = z.number().int().optional();

const declareBody = z.object({
  title: z.string().max(500),
  severity,
  serviceIds: z.array(z.string().max(100)).max(50),
  serviceStatuses: z.record(z.string(), status).optional(),
  description: z.string().max(10000).optional(),
});
const stateBody = z.object({ state: z.enum(STATES), note: z.string().max(1000).optional(), expectedVersion: version });
const severityBody = z.object({ severity, reason: z.string().max(1000).optional(), expectedVersion: version });
const commanderBody = z.object({
  commanderId: z.string().max(100),
  note: z.string().max(1000).optional(),
  expectedVersion: version,
});
const participantBody = z.object({ userId: z.string().max(100) });
const serviceBody = z.object({ serviceId: z.string().max(100), status: status.optional() });
const resolveBody = z.object({
  restorations: z.array(z.object({ serviceId: z.string().max(100), to: z.union([status, z.literal("leave")]) })).max(50),
  summary: z.string().max(5000).optional(),
  expectedVersion: version,
});

export function incidentsRouter(svc: IncidentService): express.Router {
  const r = express.Router();
  const uid = (req: express.Request) => req.user!.id;
  const id = (req: express.Request) => req.params.id!;

  r.post("/", ah((req, res) => {
    res.status(201).json(svc.declareIncident(uid(req), parse(declareBody, req.body)));
  }));
  r.get("/:id", ah((req, res) => res.json(svc.getIncident(uid(req), id(req)))));

  r.post("/:id/state", ah((req, res) => {
    const b = parse(stateBody, req.body);
    res.json(svc.changeState(uid(req), id(req), b.state, b.note, b.expectedVersion));
  }));
  r.post("/:id/severity", ah((req, res) => {
    const b = parse(severityBody, req.body);
    res.json(svc.changeSeverity(uid(req), id(req), b.severity, b.reason, b.expectedVersion));
  }));
  r.post("/:id/commander", ah((req, res) => {
    const b = parse(commanderBody, req.body);
    res.json(svc.changeCommander(uid(req), id(req), b.commanderId, b.note, b.expectedVersion));
  }));

  r.post("/:id/participants", ah((req, res) => {
    res.json(svc.addParticipant(uid(req), id(req), parse(participantBody, req.body).userId));
  }));
  r.post("/:id/join", ah((req, res) => res.json(svc.joinIncident(uid(req), id(req)))));
  r.delete("/:id/participants/:userId", ah((req, res) => {
    res.json(svc.removeParticipant(uid(req), id(req), req.params.userId!));
  }));

  r.post("/:id/services", ah((req, res) => {
    const b = parse(serviceBody, req.body);
    res.json(svc.addAffectedService(uid(req), id(req), b.serviceId, b.status));
  }));
  r.delete("/:id/services/:serviceId", ah((req, res) => {
    res.json(svc.removeAffectedService(uid(req), id(req), req.params.serviceId!));
  }));

  r.get("/:id/resolve-preview", ah((req, res) => res.json({ items: svc.previewResolve(uid(req), id(req)) })));
  r.post("/:id/resolve", ah((req, res) => {
    const b = parse(resolveBody, req.body);
    res.json(svc.resolveIncident(uid(req), id(req), b.restorations, b.summary, b.expectedVersion));
  }));

  return r;
}
