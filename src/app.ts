import express from "express";
import { AppError } from "./shared/errors.js";
import { EventBus } from "./shared/event-bus.js";
import { Db } from "./shared/db.js";
import type { Config } from "./config/index.js";
import { TimelineService, migrateTimeline } from "./modules/m03-timeline/index.js";
import { UserRepository, UserService, usersRouter, migrateUsers } from "./modules/m02-users/index.js";
import { ServiceCatalog, servicesRouter, migrateServices } from "./modules/m04-services/index.js";
import {
  IncidentRepository,
  IncidentService,
  incidentsRouter,
  migrateIncidents,
  type RoomPort,
} from "./modules/m05-incidents/index.js";
import {
  AuthService,
  authRouter,
  authenticateRequest,
  requireAuthExcept,
  migrateAuth,
  type AuthOptions,
} from "./modules/m01-auth/index.js";

export interface AppDeps {
  bus?: EventBus;
  db?: Db;
  auth?: Partial<AuthOptions>;
  /** M09 plugs in here; defaults to the stub room creator. */
  rooms?: RoomPort;
}

/** Paths reachable without a session. Everything else is default-deny. */
const PUBLIC_PATHS = ["/health", "/auth/login"];

export function createApp(config: Config, deps: AppDeps = {}) {
  const bus = deps.bus ?? new EventBus();
  const db = deps.db ?? new Db(config.NODE_ENV === "test" ? ":memory:" : config.DB_PATH);

  migrateUsers(db);
  migrateTimeline(db);
  migrateAuth(db);
  migrateServices(db);
  migrateIncidents(db);

  const users = new UserRepository(db);
  const incidentRepo = new IncidentRepository(db);
  // M03 and M01 depend on each other (audit events vs. permission checks): bind late.
  let auth!: AuthService;
  const timeline = new TimelineService(db, bus, incidentRepo, (actor, key, ctx) =>
    auth.timelineAuthorize()(actor, key, ctx),
  );
  auth = new AuthService(db, users, timeline, deps.auth);
  // Incident context (commander, participant) is derived server-side, never taken from clients.
  auth.setContextResolver((incidentId, userId) => incidentRepo.authContext(incidentId, userId));
  const userService = new UserService(db, users, auth, timeline, (userId) => incidentRepo.isActiveCommander(userId));

  const services = new ServiceCatalog(db, auth, timeline, users, incidentRepo);
  const incidents = new IncidentService(db, auth, timeline, users, services, incidentRepo, deps.rooms);

  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "100kb" }));
  app.use(authenticateRequest(auth));

  app.get("/health", (_req, res) => {
    res.json({ status: "ok", env: config.NODE_ENV, emailMode: config.EMAIL_MODE });
  });

  app.use(requireAuthExcept(PUBLIC_PATHS));
  app.use("/auth", authRouter(auth));
  app.use("/users", usersRouter(userService));
  app.use("/services", servicesRouter(services));
  app.use("/incidents", incidentsRouter(incidents));

  // Further module routers are mounted here as phases land.

  app.use((_req, res) => {
    res.status(404).json({ error: { code: "not_found", message: "Route not found" } });
  });
  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (err instanceof AppError) {
      res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
      return;
    }
    console.error(err);
    res.status(500).json({ error: { code: "internal_error", message: "Internal error" } });
  });

  return { app, bus, db, users, userService, services, incidents, incidentRepo, timeline, auth };
}
