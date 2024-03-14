import crypto from "node:crypto";
import { createClient } from "redis";
import { defer, lastValueFrom, type Observable } from "rxjs";
import type {
  NestInterceptor,
  ExecutionContext,
  CallHandler,
} from "@nestjs/common";
import type { Database, Tx } from "./database.js";
import { DomainError, fail, hash } from "./runtime.js";
import { canonical } from "./ledger.js";
import { z, ZodError } from "zod";
export const Payment = z
  .object({
    source: z.enum(["wallet-aline", "wallet-bosco"]),
    destination: z.enum(["wallet-aline", "wallet-bosco"]),
    amountRwf: z.number().int().min(1).max(1000000000),
    currency: z.literal("RWF"),
  })
  .strict();
export type Stored = {
  digest: string;
  status: number;
  content_type: string;
  response_text: string;
};
export async function coordinator() {
  const namespace =
    "idempopay:v1:" +
    hash(
      process.env.REDIS_NAMESPACE ??
        process.env.DATABASE_URL ??
        "ephemeral-" + crypto.randomUUID(),
    ).slice(0, 24) +
    ":";
  const redis = process.env.REDIS_URL
    ? createClient({
        url: process.env.REDIS_URL,
        socket: { connectTimeout: 1500, reconnectStrategy: () => false },
        disableOfflineQueue: true,
      })
    : null;
  redis?.on("error", () => {});
  if (redis) await redis.connect();
  const local = new Map<string, { token: string; until: number }>(),
    cache = new Map<string, Stored>();
  return {
    mode: redis
      ? "Redis + durable PostgreSQL receipts"
      : "Explicit portable in-process coordinator + PostgreSQL receipts",
    async get(key: string) {
      if (redis) {
        const v = await redis.get(namespace + "response:" + key);
        if (!v) return null;
        try {
          return JSON.parse(v) as Stored;
        } catch {
          return null;
        }
      }
      return cache.get(key) ?? null;
    },
    async put(key: string, value: Stored) {
      if (redis)
        await redis.set(namespace + "response:" + key, JSON.stringify(value), {
          EX: 86400,
        });
      else {
        if (cache.size > 1000) cache.clear();
        cache.set(key, value);
      }
    },
    async acquire(key: string, token: string) {
      if (redis)
        return (
          (await redis.set(namespace + "lock:" + key, token, {
            NX: true,
            PX: 3000,
          })) === "OK"
        );
      const v = local.get(key);
      if (v && v.until > Date.now()) return false;
      local.set(key, { token, until: Date.now() + 3000 });
      return true;
    },
    async renew(key: string, token: string) {
      if (redis)
        return await redis.eval(
          "if redis.call('GET',KEYS[1])==ARGV[1] then return redis.call('PEXPIRE',KEYS[1],ARGV[2]) else return 0 end",
          { keys: [namespace + "lock:" + key], arguments: [token, "3000"] },
        );
      const v = local.get(key);
      if (v?.token === token) v.until = Date.now() + 3000;
    },
    async release(key: string, token: string) {
      if (redis)
        await redis.eval(
          "if redis.call('GET',KEYS[1])==ARGV[1] then return redis.call('DEL',KEYS[1]) else return 0 end",
          { keys: [namespace + "lock:" + key], arguments: [token] },
        );
      else if (local.get(key)?.token === token) local.delete(key);
    },
    async clearResponses() {
      if (redis) {
        for await (const keys of redis.scanIterator({
          MATCH: namespace + "response:*",
          COUNT: 100,
        }))
          if (keys.length) await redis.del(keys);
      } else cache.clear();
    },
    async close() {
      if (redis?.isOpen) await redis.close();
      local.clear();
      cache.clear();
    },
  };
}
export type Coordinator = Awaited<ReturnType<typeof coordinator>>;
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(
    private db: Database,
    private cache: Coordinator,
    private execute: (
      tx: Tx,
      actor: string,
      body: z.infer<typeof Payment>,
    ) => Promise<any>,
  ) {}
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    return defer(async () => {
      const req = context.switchToHttp().getRequest(),
        res = context.switchToHttp().getResponse();
      let lockKey = "",
        owner = "",
        renewal: ReturnType<typeof setInterval> | undefined;
      try {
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
        const token =
          req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1] ??
          req.headers.cookie
            ?.split(";")
            .map((s: string) => s.trim())
            .find((s: string) => s.startsWith("idempopay_session="))
            ?.split("=")[1];
