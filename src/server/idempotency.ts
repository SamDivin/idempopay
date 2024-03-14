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
