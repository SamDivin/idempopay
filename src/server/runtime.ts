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
