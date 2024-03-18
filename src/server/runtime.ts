import "reflect-metadata";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  Controller,
  Module,
  Get,
  Post,
  Patch,
  Delete,
  Req,
  Res,
  UseInterceptors,
  type NestInterceptor,
} from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import express, { type Request, type Response } from "express";
import { ZodError } from "zod";
import type { Database, Tx } from "./database.js";
export type Principal = { id: string; name: string; role: string };
export type Context = { req: Request; res: Response; user: Principal };
export type Route = {
  method: "GET" | "POST" | "PATCH" | "DELETE";
  path: string;
  roles?: string[];
  interceptor?: NestInterceptor;
  managedResponse?: boolean;
  handle: (c: Context) => Promise<unknown>;
};
export class DomainError extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(code);
  }
}
export const fail = (status: number, code: string): never => {
  throw new DomainError(status, code);
};
export const uid = (prefix: string) => `${prefix}-${crypto.randomUUID()}`;
export const hash = (text: string) =>
  crypto.createHash("sha256").update(text).digest("hex");
export async function audit(
  db: Tx,
  user: Principal,
  event: string,
  detail: unknown,
) {
  await db.query(
    "INSERT INTO activity (id,actor,event,detail) VALUES ($1,$2,$3,$4)",
    [uid("evt"), user.name, event, JSON.stringify(detail)],
  );
}
export async function authTables(db: Database) {
  await db.exec(`
CREATE TABLE IF NOT EXISTS demo_users (id TEXT PRIMARY KEY,name TEXT NOT NULL,role TEXT NOT NULL,salt TEXT NOT NULL,password_hash TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS auth_sessions (token_hash TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES demo_users(id),expires_at TIMESTAMPTZ NOT NULL);
CREATE TABLE IF NOT EXISTS activity (id TEXT PRIMARY KEY,seq BIGSERIAL,actor TEXT NOT NULL,event TEXT NOT NULL,detail JSONB NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE OR REPLACE FUNCTION activity_immutable() RETURNS TRIGGER LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'AUDIT_IMMUTABLE'; END; $$;
DROP TRIGGER IF EXISTS activity_no_mutation ON activity;
CREATE TRIGGER activity_no_mutation BEFORE UPDATE OR DELETE ON activity FOR EACH ROW EXECUTE FUNCTION activity_immutable();
`);
}
export async function runtime(options: {
  db: Database;
  root: string;
  slug: string;
  users: Principal[];
  routes: Route[];
}) {
  const { db, root, slug, users } = options;
  const prefix = "/apps/" + slug;
  if (
    process.env.NODE_ENV === "production" &&
    process.env.DEMO_AUTH_ENABLED !== "true"
  )
    throw Error(
      "Configure real identity or explicitly enable demo authentication for this showcase.",
    );
  await authTables(db);
  const password = process.env.DEMO_PASSWORD || "demo-progress2023";
  for (const user of users) {
    const salt = crypto.randomBytes(16).toString("hex");
    const digest = crypto.scryptSync(password, salt, 32).toString("hex");
    await db.query(
      "INSERT INTO demo_users (id,name,role,salt,password_hash) VALUES ($1,$2,$3,$4,$5) ON CONFLICT(id) DO NOTHING",
      [user.id, user.name, user.role, salt, digest],
    );
  }
  async function authenticate(
    raw: string | undefined,
  ): Promise<Principal | null> {
    if (!raw) return null;
    const q = await db.query<Principal>(
      `SELECT u.id,u.name,u.role FROM auth_sessions s JOIN demo_users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>now()`,
      [hash(raw)],
    );
    return q.rows[0] ?? null;
  }
  function tokenFrom(req: Request) {
    const bearer = req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1];
    if (bearer) return bearer;
    return req.headers.cookie
      ?.split(";")
      .map((x) => x.trim())
      .find((x) => x.startsWith(slug + "_session="))
      ?.split("=")[1];
  }
  const attempts = new Map<string, { count: number; until: number }>();
  const routes: Route[] = [
    {
      method: "GET",
      path: "health",
      roles: ["PUBLIC"],
      handle: async () => ({
        status: "ok",
        service: slug,
        framework: "NestJS 11",
        database: process.env.DATABASE_URL ? "PostgreSQL" : "PGlite PostgreSQL",
      }),
    },
    {
      method: "POST",
      path: "session",
      roles: ["PUBLIC"],
      handle: async ({ req, res }) => {
        const key = req.ip ?? "local",
          now = Date.now();
        let bucket = attempts.get(key);
        if (!bucket || bucket.until < now) {
          bucket = { count: 0, until: now + 60000 };
          attempts.set(key, bucket);
        }
        if (++bucket.count > 30) fail(429, "LOGIN_RATE_LIMIT");
        const { userId, password: submitted, channel } = req.body ?? {};
        if (
          typeof userId !== "string" ||
          typeof submitted !== "string" ||
          submitted.length > 128
        )
          fail(400, "INVALID_LOGIN");
        const q = await db.query<
          Principal & { salt: string; password_hash: string }
        >("SELECT * FROM demo_users WHERE id=$1", [userId]);
        const user = q.rows[0];
        if (
          !user ||
          !crypto.timingSafeEqual(
            crypto.scryptSync(submitted, user.salt, 32),
            Buffer.from(user.password_hash, "hex"),
          )
        )
          fail(401, "INVALID_LOGIN");
        const token = crypto.randomBytes(32).toString("hex");
        await db.query(
          "INSERT INTO auth_sessions (token_hash,user_id,expires_at) VALUES ($1,$2,now()+interval '1 hour')",
          [hash(token), user.id],
        );
        res.cookie(slug + "_session", token, {
          httpOnly: true,
          sameSite: "strict",
          secure: req.secure || req.headers["x-forwarded-proto"] === "https",
          path: prefix,
          maxAge: 3600000,
        });
        return {
          user: { id: user.id, name: user.name, role: user.role },
          ...(channel === "mobile" ? { token } : {}),
        };
      },
    },
    { method: "GET", path: "me", handle: async ({ user }) => ({ user }) },
    {
      method: "DELETE",
      path: "session",
      handle: async ({ req, res }) => {
        await db.query("DELETE FROM auth_sessions WHERE token_hash=$1", [
          hash(tokenFrom(req) || ""),
        ]);
        res.clearCookie(slug + "_session", { path: prefix });
        return { signedOut: true };
      },
    },
    ...options.routes,
  ];
  class ApiController {}
  const decorators = { GET: Get, POST: Post, PATCH: Patch, DELETE: Delete };
  routes.forEach((route, index) => {
    const name = "route" + index;
    Object.defineProperty(ApiController.prototype, name, {
      value: async function (req: Request, res: Response) {
        try {
          if (!["GET", "HEAD"].includes(req.method)) {
            const origin = req.headers.origin;
            if (
              origin &&
              origin !==
                `${req.headers["x-forwarded-proto"] ?? req.protocol}://${req.get("host")}`
            )
              fail(403, "ORIGIN_REJECTED");
            if (
              !req.headers.authorization &&
              req.get("X-Requested-With") !== "progression"
            )
              fail(403, "CSRF_HEADER_REQUIRED");
          }
          const user = await authenticate(tokenFrom(req));
          if (!route.roles?.includes("PUBLIC") && !user)
            fail(401, "AUTHENTICATION_REQUIRED");
          if (
            route.roles &&
            !route.roles.includes("PUBLIC") &&
            !route.roles.includes(user!.role)
          )
            fail(403, "ROLE_FORBIDDEN");
          const value = await route.handle({
            req,
            res,
            user: user ?? {
              id: "anonymous",
              name: "Anonymous",
              role: "PUBLIC",
            },
          });
          if (route.managedResponse) return value;
          if (!res.headersSent) res.json(value ?? {});
        } catch (error) {
          if (route.managedResponse) throw error;
          if (res.headersSent) return;
          if (error instanceof DomainError) {
            res.status(error.status).json({ error: error.code });
          } else if (error instanceof ZodError) {
            res
              .status(400)
              .json({ error: "VALIDATION_ERROR", issues: error.issues });
          } else if (
            error &&
            typeof error === "object" &&
            "code" in error &&
            [
              "23505",
              "23P01",
              "23514",
              "P0001",
              "40001",
              "40P01",
              "42501",
            ].includes(String(error.code))
          ) {
            res.status(error.code === "42501" ? 403 : 409).json({
              error:
                error.code === "23P01"
                  ? "SHIFT_OVERLAP"
                  : error.code === "23505"
                    ? "DUPLICATE_RECORD"
                    : "DATABASE_INVARIANT_REJECTED",
            });
          } else {
            console.error(
              slug,
              error instanceof Error ? error.message : "Unhandled error",
            );
            res.status(500).json({ error: "INTERNAL_ERROR" });
          }
        }
      },
      writable: true,
      configurable: true,
    });
    const descriptor = Object.getOwnPropertyDescriptor(
      ApiController.prototype,
      name,
    )!;
    decorators[route.method](route.path)(
      ApiController.prototype,
      name,
      descriptor,
    );
    if (route.interceptor)
      UseInterceptors(route.interceptor)(
        ApiController.prototype,
        name,
        descriptor,
      );
    Req()(ApiController.prototype, name, 0);
    Res()(ApiController.prototype, name, 1);
  });
  Controller("api")(ApiController);
  class ApplicationModule {}
  Module({ controllers: [ApiController] })(ApplicationModule);
  const nest = await NestFactory.create(ApplicationModule, { logger: false });
  const exportDir = path.join(root, "web-export");
  let hashes: string[] = [];
  const index = path.join(exportDir, "index.html");
  if (fs.existsSync(index)) {
    const html = fs.readFileSync(index, "utf8");
    hashes = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)]
      .filter((m) => m[1])
      .map(
        (m) =>
          `'sha256-${crypto.createHash("sha256").update(m[1]).digest("base64")}'`,
      );
  }
  nest.use((req: Request, res: Response, next: () => void) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "same-origin");
    res.setHeader("X-Correlation-Id", crypto.randomUUID());
    res.setHeader(
      "Content-Security-Policy",
      `default-src 'self'; script-src 'self' ${hashes.join(" ")}; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self'; frame-ancestors 'self'; base-uri 'self'; object-src 'none'`,
    );
    next();
  });
  nest.use(express.static(exportDir));
  await nest.init();
  const app = nest.getHttpAdapter().getInstance();
  app.disable("x-powered-by");
  return {
    app,
    nest,
    authenticate,
    tokenFrom,
    dispose: async () => {
      await nest.close();
      await db.close();
    },
  };
}
