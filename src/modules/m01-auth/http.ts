import express, { type NextFunction, type Request, type RequestHandler, type Response } from "express";
import { z } from "zod";
import { UnauthenticatedError, ValidationError } from "../../shared/errors.js";
import type { User } from "../m02-users/repository.js";
import type { AuthService } from "./service.js";

declare module "express-serve-static-core" {
  interface Request {
    user?: User;
    token?: string;
  }
}

/** Wrap async handlers so rejections reach the error middleware (Express 4). */
export const ah =
  (fn: (req: Request, res: Response) => Promise<unknown> | unknown): RequestHandler =>
  (req, res, next) => {
    Promise.resolve(fn(req, res)).catch(next);
  };

/** Parse request input with zod; failures become a 422 ValidationError. */
export function parse<T extends z.ZodTypeAny>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data);
  if (!r.success) throw new ValidationError("Invalid input", r.error.flatten());
  return r.data;
}

/** Populates req.user / req.token from `Authorization: Bearer <token>` when valid. */
export function authenticateRequest(auth: AuthService): RequestHandler {
  return (req, _res, next) => {
    const header = req.header("authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
    if (token) {
      const user = auth.authenticate(token);
      if (user) {
        req.user = user;
        req.token = token;
      }
    }
    next();
  };
}

/** Default-deny: every route requires a session unless its path is allow-listed. */
export function requireAuthExcept(publicPaths: string[]): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (publicPaths.includes(req.path) || req.user) return next();
    next(new UnauthenticatedError());
  };
}

const loginBody = z.object({ email: z.string().min(1).max(254), password: z.string().min(1).max(200) });
const changeBody = z.object({ currentPassword: z.string().min(1).max(200), newPassword: z.string().min(1).max(200) });
const ctxQuery = z.object({
  incidentId: z.string().optional(),
  incidentCommanderId: z.string().optional(),
  isParticipant: z.enum(["true", "false"]).optional(),
});

export function authRouter(auth: AuthService): express.Router {
  const r = express.Router();

  r.post("/login", ah(async (req, res) => {
    const { email, password } = parse(loginBody, req.body);
    res.json(await auth.login(email, password));
  }));

  r.post("/logout", ah((req, res) => {
    auth.logout(req.token!);
    res.json({ ok: true });
  }));

  r.get("/me", ah((req, res) => {
    res.json({ user: auth.getCurrentUser(req.token!) });
  }));

  r.post("/change-password", ah(async (req, res) => {
    const { currentPassword, newPassword } = parse(changeBody, req.body);
    await auth.changePassword(req.token!, currentPassword, newPassword);
    res.json({ ok: true });
  }));

  /** Permission keys granted to the caller, optionally in an incident context (for hiding controls). */
  r.get("/permissions", ah((req, res) => {
    const q = parse(ctxQuery, req.query);
    res.json({
      permissions: auth.listPermissionsFor(req.user!.id, {
        incidentId: q.incidentId,
        incidentCommanderId: q.incidentCommanderId,
        isParticipant: q.isParticipant === "true",
      }),
    });
  }));

  return r;
}
