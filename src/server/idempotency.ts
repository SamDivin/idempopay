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
        const user = token
          ? (
              await this.db.query<any>(
                "SELECT u.* FROM auth_sessions s JOIN demo_users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>now()",
                [hash(token)],
              )
            ).rows[0]
          : null;
        if (!user) fail(401, "AUTHENTICATION_REQUIRED");
        if (user.role !== "PAYER") fail(403, "ROLE_FORBIDDEN");
        const key = z.string().uuid().parse(req.get("Idempotency-Key")),
          body = Payment.parse(req.body);
        if (body.source === body.destination)
          fail(400, "DISTINCT_DESTINATION_REQUIRED");
        const digest = hash(
          canonical({ method: "POST", route: "/v1/payments", body }),
        );
        lockKey = hash(user.id + ":" + key);
        owner = crypto.randomUUID();
        const read = async () => {
          const row = (
            await this.db.query<any>(
              "SELECT digest,status,content_type,response_text FROM payment_requests WHERE actor_id=$1 AND key=$2",
              [user.id, key],
            )
          ).rows[0] as Stored | undefined;
          if (row && row.digest !== digest)
            fail(422, "IDEMPOTENCY_PAYLOAD_MISMATCH");
          return row;
        };
        const send = (r: Stored) => {
          res
            .status(r.status)
            .set("Content-Type", r.content_type)
            .send(r.response_text);
        };
        // Cache can be lost or stale: the database remains authoritative for payload and receipt identity.
        const cached = await this.cache.get(lockKey).catch(() => null),
          durable = await read();
        if (durable) {
          send(
            cached && canonical(cached) === canonical(durable)
              ? cached
              : durable,
          );
          return;
        }
        const deadline = Date.now() + 10000;
        while (
          !(await this.cache
            .acquire(lockKey, owner)
            .catch(() => fail(503, "COORDINATOR_UNAVAILABLE")))
        ) {
          const ready = await read();
          if (ready) {
            send(ready);
            return;
          }
          if (Date.now() > deadline)
            fail(503, "REQUEST_IN_FLIGHT_RETRY_SAME_KEY");
          await new Promise((r) => setTimeout(r, 20 + Math.random() * 20));
        }
        renewal = setInterval(() => {
          void this.cache.renew(lockKey, owner).catch(() => {});
        }, 800);
        renewal.unref();
        // Complete controller authentication outside the transaction; nested portable DB queries would deadlock.
        await lastValueFrom(next.handle());
        const stored = await this.db.transaction(async (tx) => {
          const inserted = await tx.query(
            "INSERT INTO payment_requests(actor_id,key,digest) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING key",
            [user.id, key, digest],
          );
          const old = (
            await tx.query<any>(
              "SELECT * FROM payment_requests WHERE actor_id=$1 AND key=$2 FOR UPDATE",
              [user.id, key],
            )
          ).rows[0];
          if (old.digest !== digest) fail(422, "IDEMPOTENCY_PAYLOAD_MISMATCH");
          if (!inserted.rows.length && old.response_text)
            return {
              digest: old.digest,
              status: old.status,
              content_type: old.content_type,
              response_text: old.response_text,
            } as Stored;
          // Only the winning durable claim executes the business callback.
          let status = 201,
            receipt: any;
          // Expected declines are stored receipts too; unexpected failures roll back the entire request.
          const allowed = (
            await tx.query<any>(
              "SELECT id FROM accounts WHERE id=$1 AND owner_id=$2",
              [body.source, user.id],
            )
          ).rows.length;
          if (!allowed) fail(403, "SOURCE_WALLET_FORBIDDEN");
          const locked = await tx.query<any>(
            "SELECT id FROM accounts WHERE id=ANY($1::text[]) ORDER BY id FOR UPDATE",
            [[body.source, body.destination]],
          );
          if (locked.rows.length !== 2) fail(400, "WALLET_NOT_FOUND");
          const b = BigInt(
            (
              await tx.query<any>(
                "SELECT COALESCE(-sum(l.delta_rwf),0)::text AS amount FROM legs l JOIN journals j ON j.id=l.journal_id WHERE l.account_id=$1 AND j.state='POSTED'",
                [body.source],
              )
            ).rows[0].amount,
          );
          if (b < BigInt(body.amountRwf)) {
            status = 409;
            receipt = {
              error: "INSUFFICIENT_FUNDS",
              currency: "RWF",
              amountRwf: String(body.amountRwf),
            };
          } else receipt = await this.execute(tx, user.id, body);
          const value = {
            digest,
            status,
            content_type: "application/json; charset=utf-8",
            response_text: JSON.stringify(receipt),
          };
          await tx.query(
            "UPDATE payment_requests SET status=$1,content_type=$2,response_text=$3,completed_at=now() WHERE actor_id=$4 AND key=$5",
            [status, value.content_type, value.response_text, user.id, key],
          );
          return value;
        });
        await this.cache.put(lockKey, stored).catch(() => {});
        send(stored);
      } catch (e) {
        if (res.headersSent) return;
        if (e instanceof DomainError)
          res.status(e.status).json({ error: e.code });
        else if (e instanceof ZodError)
          res.status(400).json({ error: "VALIDATION_ERROR", issues: e.issues });
        else if (["40001", "40P01"].includes(String((e as any)?.code)))
          res.status(503).json({ error: "DATABASE_BUSY_RETRY_SAME_KEY" });
        else {
          console.error(
            "idempopay interceptor",
            e instanceof Error ? e.message : "unknown",
          );
          res.status(500).json({ error: "INTERNAL_ERROR" });
        }
      } finally {
        if (renewal) clearInterval(renewal);
        if (lockKey && owner)
          await this.cache.release(lockKey, owner).catch(() => {});
      }
    });
  }
}
